//! Prints the sounds of a text: `cargo run -p unmetered-pronounce --example say -- [gb] < text.txt`

use std::io::Read;
use unmetered_pronounce::{Accent, Pronouncer};

fn main() {
    let accent = match std::env::args().nth(1).as_deref() {
        Some("gb") => Accent::British,
        _ => Accent::American,
    };
    let mut text = String::new();
    std::io::stdin()
        .read_to_string(&mut text)
        .expect("a UTF-8 text");
    let reading = Pronouncer::new(accent).read(&text);
    for part in &reading.parts {
        println!("{}  [{} ms]", part.sounds, part.pause_ms);
    }
    if reading.skipped {
        println!("(some of the text is not in Latin letters)");
    }
}
