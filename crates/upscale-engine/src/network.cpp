// The few calls into ncnn, for network.rs. ncnn's own C interface cannot look
// for graphics cards.

#include <cstring>
#include <memory>

#include <gpu.h>
#include <net.h>

extern "C" {

// The number of the graphics card with the most memory, preferring real cards
// over graphics inside a processor. Returns -1 without one. The name is cut to
// fit.
int network_find_gpu(char* name, int size) {
    if (ncnn::create_gpu_instance() != 0) return -1;
    int best = -1;
    uint32_t best_memory = 0;
    bool best_is_card = false;
    for (int i = 0; i < ncnn::get_gpu_count(); i++) {
        const int type = ncnn::get_gpu_info(i).type();
        if (type == 3) continue;  // a processor that pretends
        const bool card = type == 0;
        const uint32_t memory = ncnn::get_gpu_device(i)->get_heap_budget();
        if (best >= 0 && (best_is_card > card || (best_is_card == card && best_memory >= memory))) continue;
        best = i;
        best_memory = memory;
        best_is_card = card;
    }
    if (best >= 0) {
        strncpy_s(name, size, ncnn::get_gpu_info(best).device_name(), _TRUNCATE);
    }
    return best;
}

// `numbers` must stay where it is as long as the network. `gpu` is -1 for the
// processor. Returns null when it cannot be loaded.
void* network_load(const char* layers, const unsigned char* numbers, int gpu, int threads) {
    auto net = std::make_unique<ncnn::Net>();
    net->opt.num_threads = threads;
    net->opt.use_vulkan_compute = gpu >= 0;
    if (gpu >= 0) net->set_vulkan_device(gpu);
    if (net->load_param_mem(layers) != 0) return nullptr;
    if (net->load_model(numbers) == 0) return nullptr;
    return net.release();
}

// Takes red, green, blue bytes. Gives all red values from 0 to 1, then green,
// then blue, for an image `scale` times as wide and high. Returns 0 on success.
int network_run(const void* network, const unsigned char* rgb, int width, int height, int scale, float* out) {
    ncnn::Mat data = ncnn::Mat::from_pixels(rgb, ncnn::Mat::PIXEL_RGB, width, height);
    if (data.empty()) return 1;
    const float norm[3] = {1 / 255.f, 1 / 255.f, 1 / 255.f};
    data.substract_mean_normalize(nullptr, norm);
    ncnn::Extractor extractor = static_cast<const ncnn::Net*>(network)->create_extractor();
    ncnn::Mat result;
    if (extractor.input("data", data) != 0 || extractor.extract("output", result) != 0) return 1;
    if (result.w != width * scale || result.h != height * scale || result.c != 3) return 1;
    const size_t values = (size_t)result.w * result.h;
    for (int c = 0; c < 3; c++) memcpy(out + c * values, result.channel(c), values * sizeof(float));
    return 0;
}
}
