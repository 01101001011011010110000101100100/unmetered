//! Stands in for the image engine in tests: the result is a copy of the image,
//! which must be a PNG. These widths make it misbehave: 13 never ends, 14
//! crashes on the graphics card, 15 fails everywhere.

use std::{
    fs,
    io::{BufRead, Write},
    path::Path,
    time::Duration,
};
use unmetered_upscale_protocol::{BEFORE, Event, Failure, RESULT, Request, SMALL, TILE, tile_name};

fn main() {
    let mut lines = std::io::stdin().lock().lines();
    let line = lines.next().expect("a request").expect("text");
    let request: Request = serde_json::from_str(&line).expect("a request");
    std::thread::spawn(|| {
        let _ = std::io::stdin().lock().lines().count();
        std::process::exit(0);
    });
    send(&match work(&request) {
        Ok((width, height)) => Event::Done {
            width,
            height,
            transparent: false,
        },
        Err(reason) => Event::Failed { reason },
    });
}

fn work(request: &Request) -> Result<(u32, u32), Failure> {
    match request {
        Request::Open { image, folder } => {
            let size = size(image)?;
            fs::copy(image, folder.join(BEFORE)).map_err(|_| Failure::Disk)?;
            Ok(size)
        }
        Request::Enlarge {
            image,
            folder,
            model,
            scale,
            gpu,
            view,
            ..
        } => {
            fs::metadata(model).map_err(|_| Failure::Model)?;
            let (width, height) = size(image)?;
            send(&Event::Started {
                gpu: gpu.then(|| "Fake GPU".into()),
            });
            for i in 1..=4 {
                send(&Event::Progress {
                    done: i as f32 / 5.0,
                });
                // 16 is quick, for long lists.
                std::thread::sleep(Duration::from_millis(if width == 16 { 0 } else { 50 }));
            }
            match width {
                13 => std::thread::sleep(Duration::from_secs(60)),
                14 if *gpu => std::process::exit(3),
                15 => return Err(Failure::Engine),
                _ => (),
            }
            let (width, height) = (width * scale, height * scale);
            let mut names = vec![RESULT.to_owned()];
            if *view {
                names.push(SMALL.to_owned());
            }
            for row in (0..height.div_ceil(TILE)).filter(|_| *view) {
                names.extend((0..width.div_ceil(TILE)).map(|column| tile_name(column, row)));
            }
            for name in names {
                fs::copy(image, folder.join(name)).map_err(|_| Failure::Disk)?;
            }
            Ok((width, height))
        }
        Request::Jpeg { image, output } => {
            fs::copy(image, output).map_err(|_| Failure::Disk)?;
            size(image)
        }
    }
}

/// From the start of a PNG file.
fn size(image: &Path) -> Result<(u32, u32), Failure> {
    let bytes = fs::read(image).map_err(|_| Failure::Image)?;
    if !bytes.starts_with(b"\x89PNG") {
        return Err(Failure::Image);
    }
    let number = |at: usize| {
        let bytes = bytes.get(at..at + 4)?.try_into().ok()?;
        Some(u32::from_be_bytes(bytes))
    };
    number(16).zip(number(20)).ok_or(Failure::Image)
}

fn send(event: &Event) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{}", serde_json::to_string(event).expect("JSON"));
    let _ = out.flush();
}
