//! Finds out who speaks when. Always on the processor.

use crate::{audio::SAMPLE_RATE, media, send};
use std::fs;
use unmetered_speakers::{Listener, Models, RATE};
use unmetered_transcribe_protocol::{Event, Failure, SpeakersRequest, Turn};

const _: () = assert!(RATE as u64 == SAMPLE_RATE);

pub fn run(request: &SpeakersRequest) -> Result<(), Failure> {
    // Before the models, so that an unusable file fails at once.
    let mut media = media::open(&request.media)?;
    let read = |path| fs::read(path).map_err(|_| Failure::Model);
    let models = Models::load(&read(&request.turns_model)?, &read(&request.voices_model)?);
    let models = models.map_err(|_| Failure::Model)?;
    send(&Event::Started {
        gpu: None,
        duration_ms: media.duration_ms(),
    });

    let mut listener = Listener::new(&models, request.threads.into());
    let mut sound = Vec::new();
    let mut position = 0;
    let mut heard = false;
    loop {
        let more = match media.read(&mut sound) {
            Ok(more) => more,
            // What comes before a damaged place still counts.
            Err(_) if heard => false,
            Err(reason) => return Err(reason),
        };
        heard |= !sound.is_empty();
        listener.hear(&sound).map_err(|_| Failure::Engine)?;
        sound.clear();
        if listener.position_ms() > position {
            position = listener.position_ms();
            send(&Event::Progress {
                position_ms: position,
            });
        }
        if !more {
            break;
        }
    }
    let people = request.people.map(usize::from);
    let turns = listener.finish(people).map_err(|_| Failure::Engine)?;
    let start = media.start_ms();
    for turn in turns {
        send(&Event::Turn(Turn {
            start_ms: start + turn.start_ms,
            end_ms: start + turn.end_ms,
            speaker: turn.speaker,
        }));
    }
    Ok(())
}
