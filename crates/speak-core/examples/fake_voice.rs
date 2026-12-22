//! Stands in for the speech engine in tests: every part becomes a short tone.
//! These words in the text make it misbehave: "wait" never ends, "crash" crashes
//! on the graphics card, "later" crashes a kept engine, "disk" reports a full
//! disk. "wait" also works as the description of a voice.

use std::io::{BufRead, Write};
use unmetered_speak_protocol::{Event, Failure, Request, SAMPLE_RATE, Voice, wav};

const PART_MS: u32 = 400;

fn main() {
    let (sender, lines) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            let _ = sender.send(line);
        }
        std::process::exit(0);
    });
    for (i, line) in lines.iter().enumerate() {
        let request: Request = serde_json::from_str(&line).expect("a request");
        if i == 0 {
            count_start(&request);
        }
        if i > 0 && request.parts.iter().any(|p| p.text.contains("later")) {
            std::process::exit(3);
        }
        if !speak(&request) {
            return;
        }
    }
}

/// One byte per start, so that tests can see when the engine was kept.
fn count_start(request: &Request) {
    std::fs::create_dir_all(&request.unpacked).expect("a folder");
    let file = request.unpacked.join("starts");
    let mut file = std::fs::File::options()
        .create(true)
        .append(true)
        .open(file);
    let _ = file.as_mut().map(|f| f.write_all(b"."));
}

/// False ends the engine.
fn speak(request: &Request) -> bool {
    send(&Event::Started {
        gpu: request.gpu.then(|| "Fake GPU".into()),
    });
    if let Voice::Cloned { sample, .. } | Voice::ClonedLanguages { sample, .. } = &request.voice {
        wav::read(sample).expect("a sample");
    }
    let waits = matches!(&request.voice, Voice::Described { description } if description == "wait");
    let mut sound = match request.continue_at {
        Some(samples) => wav::read(&request.output).expect("a sound")[..samples as usize].to_vec(),
        None => Vec::new(),
    };
    for (i, part) in request.parts.iter().enumerate() {
        let has = |word: &str| part.text.to_lowercase().contains(word);
        if (has("kɹˈæʃ") || has("crash")) && request.gpu {
            std::process::exit(3);
        }
        if has("dˈɪsk") || has("disk") {
            send(&Event::Failed {
                reason: Failure::Disk,
            });
            return false;
        }
        for n in 0..SAMPLE_RATE * PART_MS / 1000 {
            let time = n as f32 / SAMPLE_RATE as f32;
            let tone = (time * 440.0 * std::f32::consts::TAU).sin() * 3000.0;
            sound.push(tone as i16);
        }
        wav::write(&request.output, &sound).expect("a folder");
        send(&Event::Progress {
            parts: i + 1,
            samples: sound.len() as u64,
        });
        if waits || part.text.contains("wˈAt") || has("wait") {
            std::thread::sleep(std::time::Duration::from_secs(60));
        }
    }
    wav::write(&request.output, &sound).expect("a folder");
    send(&Event::Done {
        duration_ms: sound.len() as u64 * 1000 / u64::from(SAMPLE_RATE),
    });
    true
}

fn send(event: &Event) {
    let mut out = std::io::stdout().lock();
    let json = serde_json::to_string(event).expect("JSON");
    let _ = writeln!(out, "{json}");
    let _ = out.flush();
}
