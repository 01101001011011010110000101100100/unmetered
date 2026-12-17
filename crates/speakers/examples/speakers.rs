//! Prints who speaks when in a WAV file (16 kHz, one channel, 16 bit):
//! `cargo run --release --example speakers -- turns.onnx voices.onnx talk.wav [people]`

use std::{error::Error, fs, thread, time::Instant};
use unmetered_speakers::{Listener, Models, RATE};

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [turns, voices, wav, rest @ ..] = &args[..] else {
        return Err("give the two models and a WAV file".into());
    };
    let people = rest.first().map(|p| p.parse()).transpose()?;
    let file = fs::read(wav)?;
    let data = file.windows(4).position(|w| w == b"data");
    let start = data.ok_or("this is not a WAV file")? + 8;
    let sound: Vec<f32> = file[start..]
        .as_chunks()
        .0
        .iter()
        .map(|s| f32::from(i16::from_le_bytes(*s)) / 32768.0)
        .collect();

    let threads = match std::env::var("THREADS") {
        Ok(threads) => threads.parse()?,
        Err(_) => thread::available_parallelism()?.get().div_ceil(2),
    };
    let started = Instant::now();
    let models = Models::load(&fs::read(turns)?, &fs::read(voices)?)?;
    let mut listener = Listener::new(&models, threads);
    for part in sound.chunks(RATE) {
        listener.hear(part)?;
    }
    for turn in listener.finish(people)? {
        println!("{} {} {}", turn.start_ms, turn.end_ms, turn.speaker + 1);
    }
    eprintln!(
        "{:.0} s of sound in {:.1} s with {threads} threads",
        sound.len() as f32 / RATE as f32,
        started.elapsed().as_secs_f32()
    );
    Ok(())
}
