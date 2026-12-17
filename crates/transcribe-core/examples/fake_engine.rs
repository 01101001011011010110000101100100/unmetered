//! Stands in for the speech engine in tests. The "media file" is a script:
//!   say <start ms> <end ms> <text>   language <code>   done
//!   fail <reason>   crash   wait     nonsense
//!   gpu-crash, gpu-fail <reason>     only when run from a folder named "gpu"
//!   speakers-turn <start ms> <end ms> <person>, speakers-wait, ...   only when
//!                                    asked who speaks, where "done" is implied
//! Real WAV files, made by the recorder, always give the same text. The second
//! word of a live one comes only after its end, and is previewed before.

use std::{
    io::{BufRead, Write},
    sync::mpsc,
};
use unmetered_transcribe_protocol::{END_OF_SOUND, Event, Request, Segment, Task, Turn};

const RECORDING: &str = "say 0 1000  Recorded words.\nlanguage en\ndone\n\
    speakers-turn 0 1000 0\n";

fn main() {
    let mut line = String::new();
    let _ = std::io::stdin().lock().read_line(&mut line);
    let task: Task = serde_json::from_str(&line).expect("a request");
    let (ended, end) = mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            assert_eq!(line, END_OF_SOUND);
            let _ = ended.send(());
        }
        std::process::exit(0);
    });
    let is_gpu = std::env::current_exe()
        .ok()
        .and_then(|exe| Some(exe.parent()?.file_name()? == "gpu"))
        .unwrap_or(false);
    send(&Event::Started {
        gpu: is_gpu.then(|| "Fake GPU".into()),
        duration_ms: Some(2000),
    });
    let (media, people) = match &task {
        Task::Speakers(request) => (&request.media, Some(request.people.unwrap_or(u8::MAX))),
        Task::Speech(request) => {
            if request.live {
                live(request, is_gpu, &end);
            }
            (&request.media, None)
        }
    };
    let media = std::fs::read(media).expect("a file");
    let script = if media.starts_with(b"RIFF") {
        RECORDING.into()
    } else {
        String::from_utf8(media).expect("a script")
    };
    for line in script.lines() {
        let (command, rest) = line.split_once(' ').unwrap_or((line, ""));
        if let Some(command) = command.strip_prefix("speakers-") {
            match people {
                Some(people) if command == "turn" => turn(rest, people),
                Some(_) => act(command, rest),
                None => {}
            }
            continue;
        }
        if people.is_some() {
            continue;
        }
        match command.strip_prefix("gpu-") {
            Some(command) if is_gpu => act(command, rest),
            Some(_) => {}
            None => act(command, rest),
        }
    }
    if people.is_some() {
        act("done", "");
    }
}

/// `people` is the most there can be.
fn turn(rest: &str, people: u8) {
    let numbers: Vec<u64> = rest.split(' ').filter_map(|n| n.parse().ok()).collect();
    let [start_ms, end_ms, speaker] = numbers[..] else {
        panic!("three numbers");
    };
    send(&Event::Progress {
        position_ms: end_ms,
    });
    send(&Event::Turn(Turn {
        start_ms,
        end_ms,
        speaker: (speaker as usize).min(usize::from(people) - 1),
    }));
}

fn live(request: &Request, is_gpu: bool, end: &mpsc::Receiver<()>) {
    if is_gpu && request.language.as_deref() == Some("xx") {
        act("say", "0 500  Lost");
        act("preview", " too");
        act("crash", "");
    }
    act("say", "0 500  Recorded");
    if request.preview {
        act("preview", " worlds");
    }
    end.recv().expect("the end");
    act("say", "500 1000  words.");
    act("done", "");
}

fn act(command: &str, rest: &str) {
    match command {
        "say" => {
            let mut parts = rest.splitn(3, ' ');
            let mut number = || parts.next().and_then(|n| n.parse().ok()).expect("a time");
            let (start_ms, end_ms) = (number(), number());
            send(&Event::Segment(Segment {
                start_ms,
                end_ms,
                text: parts.next().unwrap_or_default().into(),
                speaker: None,
            }));
            send(&Event::Progress {
                position_ms: end_ms,
            });
        }
        "preview" => send(&Event::Preview { text: rest.into() }),
        "language" => send(&Event::Language { code: rest.into() }),
        "done" => {
            send(&Event::Done);
            std::process::exit(0);
        }
        "fail" => {
            println!(r#"{{"event":"failed","reason":"{rest}"}}"#);
            std::process::exit(0);
        }
        "crash" => std::process::exit(3),
        "wait" => std::thread::sleep(std::time::Duration::from_secs(60)),
        other => println!("{other}"),
    }
}

fn send(event: &Event) {
    let mut out = std::io::stdout().lock();
    let json = serde_json::to_string(event).expect("JSON");
    let _ = writeln!(out, "{json}");
    let _ = out.flush();
}
