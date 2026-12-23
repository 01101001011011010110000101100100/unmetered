// Test engine for UPS-01. Enlarges a PPM image 4x in overlapping tiles and
// blends where they meet. Memory depends on the width, not on the height.
//
// upscale <model without ending> <in.ppm> <out.ppm> <gpu, -1 = processor>
//         <tile> <context> <blend> <threads>
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

#include <gpu.h>
#include <net.h>

static const int SCALE = 4;

// 1 inside the tile, falling to 0 across the band shared with a neighbour.
// The two neighbours always add up to 1.
static float weight(int p, int from, int to, int band, bool first, bool last) {
    float w = 1.f;
    if (band == 0) return p >= from && p < to ? 1.f : 0.f;
    if (!first) w = std::min(w, (p - (from - band) + 0.5f) / (2 * band));
    if (!last) w = std::min(w, ((to + band) - p - 0.5f) / (2 * band));
    return std::clamp(w, 0.f, 1.f);
}

int main(int argc, char** argv) {
    if (argc != 9) return fprintf(stderr, "wrong arguments\n"), 2;
    const std::string model = argv[1];
    const int gpu = atoi(argv[4]), tile = atoi(argv[5]), context = atoi(argv[6]);
    const int blend = atoi(argv[7]), threads = atoi(argv[8]);
    if (tile < 2 * blend || context < blend || blend < 0) return fprintf(stderr, "bad sizes\n"), 2;

    FILE* in = fopen(argv[2], "rb");
    int w = 0, h = 0, max = 0;
    if (!in || fscanf(in, "P6 %d %d %d", &w, &h, &max) != 3 || max != 255 || w < 1 || h < 1 ||
        (long long)w * h > 100000000)
        return fprintf(stderr, "cannot read the image\n"), 1;
    fgetc(in);
    std::vector<unsigned char> source((size_t)w * h * 3);
    if (fread(source.data(), 1, source.size(), in) != source.size())
        return fprintf(stderr, "the image is cut off\n"), 1;
    fclose(in);

    auto start = std::chrono::steady_clock::now();
    ncnn::Net net;
    net.opt.num_threads = threads;
    net.opt.use_vulkan_compute = gpu >= 0;
    if (gpu >= 0) net.set_vulkan_device(gpu);
    if (net.load_param((model + ".param").c_str()) || net.load_model((model + ".bin").c_str()))
        return fprintf(stderr, "cannot load the model\n"), 1;
    auto loaded = std::chrono::steady_clock::now();

    FILE* out = fopen(argv[3], "wb");
    if (!out) return fprintf(stderr, "cannot write\n"), 1;
    const int W = w * SCALE, H = h * SCALE, band = blend * SCALE;
    fprintf(out, "P6\n%d %d\n255\n", W, H);

    // Rows of the result that still wait for the next row of tiles.
    std::vector<float> rows((size_t)W * 3 * (tile + 2 * blend) * SCALE, 0.f);
    std::vector<unsigned char> line((size_t)W * 3);
    int top = 0;  // the row of the result that rows[0] holds
    for (int y0 = 0; y0 < h; y0 += tile) {
        const int y1 = std::min(y0 + tile, h);
        for (int x0 = 0; x0 < w; x0 += tile) {
            const int x1 = std::min(x0 + tile, w);
            const int iw = x1 - x0 + 2 * context, ih = y1 - y0 + 2 * context;
            std::vector<unsigned char> piece((size_t)iw * ih * 3);
            for (int y = 0; y < ih; y++)
                for (int x = 0; x < iw; x++) {
                    const int sx = std::clamp(x0 - context + x, 0, w - 1);
                    const int sy = std::clamp(y0 - context + y, 0, h - 1);
                    std::copy_n(&source[((size_t)sy * w + sx) * 3], 3, &piece[((size_t)y * iw + x) * 3]);
                }
            ncnn::Mat data = ncnn::Mat::from_pixels(piece.data(), ncnn::Mat::PIXEL_RGB, iw, ih);
            const float norm[3] = {1 / 255.f, 1 / 255.f, 1 / 255.f};
            data.substract_mean_normalize(0, norm);
            ncnn::Mat result;
            ncnn::Extractor ex = net.create_extractor();
            if (ex.input("data", data) || ex.extract("output", result) || result.w != iw * SCALE ||
                result.h != ih * SCALE || result.c != 3)
                return fprintf(stderr, "the model failed\n"), 1;

            const int ox = (x0 - context) * SCALE, oy = (y0 - context) * SCALE;
            const int fx = std::max(x0 * SCALE - band, 0), tx = std::min(x1 * SCALE + band, W);
            const int fy = std::max(y0 * SCALE - band, 0), ty = std::min(y1 * SCALE + band, H);
            for (int c = 0; c < 3; c++)
                for (int y = fy; y < ty; y++) {
                    const float wy = weight(y, y0 * SCALE, y1 * SCALE, band, y0 == 0, y1 == h);
                    const float* from = result.channel(c).row(y - oy);
                    float* to = &rows[(size_t)(y - top) * W * 3];
                    for (int x = fx; x < tx; x++)
                        to[x * 3 + c] += from[x - ox] * wy * weight(x, x0 * SCALE, x1 * SCALE, band, x0 == 0, x1 == w);
                }
        }
        const int done = y1 == h ? H : y1 * SCALE - band;
        for (int y = top; y < done; y++) {
            const float* from = &rows[(size_t)(y - top) * W * 3];
            for (int i = 0; i < W * 3; i++)
                line[i] = (unsigned char)std::clamp(from[i] * 255.f + 0.5f, 0.f, 255.f);
            if (fwrite(line.data(), 1, line.size(), out) != line.size())
                return fprintf(stderr, "cannot write\n"), 1;
        }
        const size_t gone = (size_t)(done - top) * W * 3;
        std::copy(rows.begin() + gone, rows.end(), rows.begin());
        std::fill(rows.end() - gone, rows.end(), 0.f);
        top = done;
    }
    if (fclose(out)) return fprintf(stderr, "cannot write\n"), 1;
    auto end = std::chrono::steady_clock::now();
    auto s = [](auto a, auto b) { return std::chrono::duration<double>(b - a).count(); };
    printf("load %.1f s, enlarge %.1f s\n", s(start, loaded), s(loaded, end));
}
