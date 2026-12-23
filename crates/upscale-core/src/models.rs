//! The models: what they are, how fast they are and where their files are.

use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Arc};
pub use unmetered_desktop_core::library::ModelFile;
use unmetered_desktop_core::library::{self, Files, Library};
use unmetered_upscale_protocol::Network;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "kebab-case")]
pub enum ModelId {
    /// Comes with the app and suits every PC.
    #[default]
    Fast,
    Photo,
    Drawing,
}

impl ModelId {
    pub fn network(self) -> Network {
        match self {
            Self::Fast => Network::Fast,
            Self::Photo => Network::Photo,
            Self::Drawing => Network::Drawing,
        }
    }
}

/// The measurements come from `spikes/ups-01/README.md` (Ryzen 5 5600G, Radeon
/// RX 7600), in seconds for one million pixels of the original.
#[derive(Clone, Debug)]
pub struct Model {
    pub id: ModelId,
    pub file: ModelFile,
    pub gpu_seconds: f32,
    pub cpu_seconds: f32,
}

macro_rules! file {
    ($version:literal, $name:literal, $bytes:literal, $sha256:literal) => {
        ModelFile {
            name: $name,
            url: concat!(
                "https://github.com/xinntao/Real-ESRGAN/releases/download/",
                $version,
                "/",
                $name
            )
            .into(),
            bytes: $bytes,
            sha256: $sha256.into(),
        }
    };
}

/// Real-ESRGAN (BSD-3-Clause), the original files of its authors.
pub fn catalog() -> Vec<Model> {
    vec![
        Model {
            id: ModelId::Fast,
            file: file!(
                "v0.2.5.0",
                "realesr-general-x4v3.pth",
                4_885_111,
                "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292"
            ),
            gpu_seconds: 2.0,
            cpu_seconds: 19.0,
        },
        Model {
            id: ModelId::Photo,
            file: file!(
                "v0.1.0",
                "RealESRGAN_x4plus.pth",
                67_040_989,
                "4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1"
            ),
            gpu_seconds: 11.7,
            cpu_seconds: 390.0,
        },
        Model {
            id: ModelId::Drawing,
            file: file!(
                "v0.2.2.4",
                "RealESRGAN_x4plus_anime_6B.pth",
                17_938_799,
                "f872d837d3c90ed2e05227bed711af5671a6fd1c9f7d7e91c911a61f155e99da"
            ),
            gpu_seconds: 5.0,
            cpu_seconds: 137.0,
        },
    ]
}

/// Everything the Models page shows, read fresh each time.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub models: Vec<ModelStatus>,
    /// `None` when Windows does not report it.
    pub free_bytes: Option<u64>,
    pub download: Option<library::Progress<ModelId>>,
    pub failure: Option<library::Failure<ModelId>>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: ModelId,
    /// Part of the app, so it cannot be deleted.
    pub included: bool,
    pub gpu_seconds: f32,
    pub cpu_seconds: f32,
    #[serde(flatten)]
    pub files: Files,
}

/// Cheap to clone; all clones share the same state.
#[derive(Clone)]
pub struct Models {
    catalog: Arc<[Model]>,
    /// Where the installer puts the models that come with the app.
    included: Arc<std::path::Path>,
    library: Library<ModelId>,
}

impl Models {
    pub fn new(dir: PathBuf, included: PathBuf, catalog: Vec<Model>) -> Self {
        let others = catalog.iter().filter(|m| m.id != ModelId::Fast);
        let items = others.map(|m| (m.id, vec![m.file.clone()])).collect();
        Self {
            library: Library::new(dir, items),
            included: included.into(),
            catalog: catalog.into(),
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        // First, so a download that ends meanwhile is not shown as missing.
        let download = self.library.progress();
        let status = |m: &Model| {
            let included = m.id == ModelId::Fast;
            ModelStatus {
                id: m.id,
                included,
                gpu_seconds: m.gpu_seconds,
                cpu_seconds: m.cpu_seconds,
                files: if included {
                    Files {
                        bytes: m.file.bytes,
                        installed: true,
                        partial_bytes: 0,
                    }
                } else {
                    self.library.status(m.id)
                },
            }
        };
        Snapshot {
            models: self.catalog.iter().map(status).collect(),
            free_bytes: self.library.free_bytes(),
            failure: self.library.failure(),
            download,
        }
    }

    /// The file of an installed model.
    pub fn path(&self, id: ModelId) -> Option<PathBuf> {
        if id == ModelId::Fast {
            let model = self.catalog.iter().find(|m| m.id == id)?;
            return Some(self.included.join(model.file.name));
        }
        self.library.paths(id)?.into_iter().next()
    }

    /// Starts in the background; follow it with `snapshot`.
    pub fn start_download(&self, id: ModelId) -> Result<(), String> {
        self.library.start_download(id)
    }

    /// Stops the running download and deletes what it received.
    pub fn cancel_download(&self) {
        self.library.cancel_download();
    }

    pub fn delete(&self, id: ModelId) -> Result<(), String> {
        self.library.delete(id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::{fs, path::Path};

    #[test]
    fn the_catalog_is_pinned() {
        for m in catalog() {
            assert!(
                m.file
                    .url
                    .starts_with("https://github.com/xinntao/Real-ESRGAN/releases/download/v")
            );
            assert!(m.file.url.ends_with(m.file.name));
            assert_eq!(m.file.sha256.len(), 64);
        }
    }

    #[test]
    fn the_model_in_the_installer_is_the_original_file() {
        let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/upscaler/models");
        let model = &catalog()[0];
        let bytes = fs::read(folder.join(model.file.name)).unwrap();
        assert_eq!(bytes.len() as u64, model.file.bytes);
        let hash = Sha256::digest(&bytes);
        let hex: String = hash.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, model.file.sha256);
    }

    #[test]
    fn the_included_model_is_always_there_and_the_others_are_not() {
        let dir = tempfile::tempdir().unwrap();
        let models = Models::new(dir.path().join("models"), dir.path().into(), catalog());
        assert!(models.path(ModelId::Fast).is_some());
        assert!(models.path(ModelId::Photo).is_none());
        assert!(models.delete(ModelId::Fast).is_err());
        let json = serde_json::to_value(models.snapshot()).unwrap();
        assert_eq!(json["models"][0]["included"], true);
        assert_eq!(json["models"][0]["installed"], true);
        assert_eq!(json["models"][1]["id"], "photo");
        assert_eq!(json["models"][1]["partialBytes"], 0);
    }
}
