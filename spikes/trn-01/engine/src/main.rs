//! TRN-01 risk test: loads a ggml model and times one 16 kHz mono WAV.
//! Usage: trn01-engine devices
//!        trn01-engine run <model> <wav> <cpu | gpu device index> <threads>
use serde_json::json;
use std::time::Instant;
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

type Res<T> = Result<T, Box<dyn std::error::Error>>;

#[cfg(feature = "vulkan")]
fn devices() -> serde_json::Value {
    whisper_rs::vulkan::list_devices()
        .iter()
        .map(|d| json!({"id": d.id, "name": d.name, "vramMB": d.vram.total / 1_000_000, "freeMB": d.vram.free / 1_000_000}))
        .collect()
}

#[cfg(not(feature = "vulkan"))]
fn devices() -> serde_json::Value {
    json!([])
}

fn main() -> Res<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        ["devices"] => println!("{}", devices()),
        ["run", model, wav, device, threads] => run(model, wav, device, threads.parse()?)?,
        _ => return Err("usage: devices | run <model> <wav> <cpu|index> <threads>".into()),
    }
    Ok(())
}

fn run(model: &str, wav: &str, device: &str, threads: i32) -> Res<()> {
    let mut reader = hound::WavReader::open(wav)?;
    let spec = reader.spec();
    if spec.sample_rate != 16_000 || spec.channels != 1 || spec.bits_per_sample != 16 {
        return Err("expected 16 kHz mono 16-bit WAV".into());
    }
    let audio = reader
        .samples::<i16>()
        .map(|s| s.map(|v| f32::from(v) / 32768.0))
        .collect::<Result<Vec<f32>, _>>()?;
    let audio_s = audio.len() as f64 / 16_000.0;

    let mut cp = WhisperContextParameters::default();
    cp.use_gpu(device != "cpu").flash_attn(true);
    if device != "cpu" {
        cp.gpu_device(device.parse()?);
    }
    let t = Instant::now();
    let ctx = WhisperContext::new_with_params(model, cp)?;
    let mut state = ctx.create_state()?;
    let load_s = t.elapsed().as_secs_f64();

    // The second pass excludes one-off GPU pipeline compilation.
    let mut passes = Vec::new();
    let mut text = String::new();
    let mut segments = 0;
    for _ in 0..2 {
        let mut p = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        p.set_language(Some("en"));
        p.set_n_threads(threads);
        p.set_print_progress(false);
        p.set_print_realtime(false);
        p.set_print_timestamps(false);
        p.set_print_special(false);
        let t = Instant::now();
        state.full(p, &audio)?;
        passes.push(t.elapsed().as_secs_f64());
        text = state.as_iter().map(|s| s.to_string()).collect();
        segments = state.as_iter().count();
    }
    println!(
        "{}",
        json!({"device": device, "threads": threads, "audioS": audio_s, "loadS": load_s,
               "firstS": passes[0], "secondS": passes[1], "xRealtime": audio_s / passes[1],
               "segments": segments, "text": text.trim()})
    );
    Ok(())
}
