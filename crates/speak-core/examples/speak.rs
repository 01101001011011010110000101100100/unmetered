//! Speaks a text with the real engine and model, without the app's window:
//!   cargo run -p unmetered-speak-core --example speak -- <engine.exe>
//!       <model.gguf> <voice> <folder for the result> <text>
//! Only for ready-made voices.

use std::{path::PathBuf, thread::sleep, time::Duration};
use unmetered_speak_core::{
    mp3,
    speeches::{Choice, Dirs, Options, Speeches, Status},
    voices,
};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [engine, model, voice, folder, text] = &args[..] else {
        panic!("needs an engine, model, voice, folder and text");
    };
    let folder = PathBuf::from(folder);
    let dirs = Dirs {
        speeches: folder.join("speeches"),
        samples: folder.join("samples"),
        unpacked: folder.join("unpacked"),
    };
    let speeches = Speeches::open(dirs, engine.into());
    let voice = voices::find(voice).expect("a voice").clone();
    let options = Options {
        choice: Choice::plain(&voice, voice.models[0]),
        voice,
        sample: None,
        gpu: true,
        model: model.into(),
    };
    speeches.speak(text.clone(), options).expect("a start");
    while speeches.is_busy() {
        sleep(Duration::from_millis(50));
    }
    let made = speeches.list().remove(0);
    println!("{made:#?}");
    if made.status == Status::Done {
        let wav = speeches.sound(made.id).expect("a sound");
        mp3::convert(&wav, &wav.with_extension("mp3")).expect("an MP3");
        println!("{}", wav.display());
    }
}
