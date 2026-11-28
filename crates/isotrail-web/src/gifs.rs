use std::cell::{Cell, RefCell};
use std::panic::{RefUnwindSafe, UnwindSafe};
use std::rc::Rc;

use isotrail_bundle::SceneBundle;
use isotrail_export::{Caption, ExportError, GifClip, GifOptions};
use isotrail_options::heard_while;
use isotrail_render::{
    Frame, Gpu, Labels, Look, Motion, OverlayOptions, Overlays, TerrainMesh, TerrainRenderer,
};
use js_sys::{Object, Reflect, Uint8Array};
use wasm_bindgen::prelude::*;

use crate::export::next_task;
use crate::stills::{Files, OPTIONS, Output};
use crate::viewer::{Viewer, failure};

/// What a GIF hands over at a time while it is written, so the page holds
/// the file and WebAssembly only a part of it
const CHUNK: usize = 1 << 20;

/// Pairs of frames that follow each other, read for an estimate of a GIF's
/// size
const SAMPLE_PAIRS: usize = 8;

#[wasm_bindgen]
impl Viewer {
    /// The GIFs `isotrail render -o walk.gif` writes for this scene with
    /// `options`, as `stills` takes them, ready to `next`. A frame over
    /// `max_pixels` is refused. Fails as `stills` does, with reason `"usage"`
    /// also for animation options the tool refuses for a GIF
    pub fn gifs(
        &self,
        options: &str,
        palette: Option<String>,
        theme: Option<String>,
        max_pixels: f64,
    ) -> Result<GifsRead, JsValue> {
        let files = Files {
            palette: palette.as_deref(),
            theme: theme.as_deref(),
        };
        let (planned, warnings) = heard_while(OPTIONS, || {
            self.plan(options, &files, max_pixels, Output::Gif)
        });
        let plan = planned?;
        let motion = plan.motion.expect("a GIF's plan has a motion");
        let gif = plan
            .render
            .encoding
            .gif(plan.render.scale, motion.timeline.fps);
        Ok(GifsRead {
            gpu: self.gpu.clone(),
            renderer: self.renderer.clone(),
            bundle: plan.bundle,
            mesh: plan.mesh,
            look: plan.look,
            motion,
            gif,
            options: plan.render.overlay.options(),
            labels: plan.theme.labels,
            names: plan.names,
            overlays: plan.overlays,
            warnings,
            caption: plan.caption,
            next: Cell::new(0),
            writing: RefCell::new(None),
            busy: Cell::new(false),
        })
    }
}

/// The GIFs, written a frame at a time
#[wasm_bindgen]
pub struct GifsRead {
    gpu: Gpu,
    renderer: Rc<TerrainRenderer>,
    bundle: Rc<SceneBundle>,
    mesh: TerrainMesh,
    look: Look,
    motion: Motion,
    gif: GifOptions,
    options: OverlayOptions,
    labels: Labels,
    names: Vec<String>,
    overlays: Vec<Overlays>,
    warnings: Vec<String>,
    caption: Option<String>,
    /// The file to start next
    next: Cell<usize>,
    /// The file being written, taken while a frame is read
    writing: RefCell<Option<Writing>>,
    busy: Cell<bool>,
}

struct Writing {
    file: usize,
    clip: GifClip<Vec<u8>>,
    frame: usize,
}

// A panic aborts on wasm32, so no state is seen half changed
impl UnwindSafe for GifsRead {}
impl RefUnwindSafe for GifsRead {}

#[wasm_bindgen]
impl GifsRead {
    /// Each GIF's part of the file name, as `isotrail render` names the
    /// files of several shapes: `story`, `wide` or `640x360`
    #[wasm_bindgen(getter)]
    pub fn names(&self) -> Vec<String> {
        self.names.clone()
    }

    /// What `isotrail render` would warn about, in its words
    #[wasm_bindgen(getter)]
    pub fn warnings(&self) -> Vec<String> {
        self.warnings.clone()
    }

    /// The data credit for a caption, when the GIFs leave it out
    #[wasm_bindgen(getter)]
    pub fn caption(&self) -> Option<String> {
        self.caption.clone()
    }

    /// How many frames each GIF has
    #[wasm_bindgen(getter)]
    pub fn frames(&self) -> u32 {
        self.motion.timeline.frame_count()
    }

    /// Each GIF's width and height, as `[width, height]`
    #[wasm_bindgen(getter)]
    pub fn sizes(&self) -> Vec<js_sys::Array> {
        self.overlays
            .iter()
            .map(|overlays| {
                let framing = overlays.diorama_framing();
                js_sys::Array::of2(
                    &(framing.width * self.gif.scale).into(),
                    &(framing.height * self.gif.scale).into(),
                )
            })
            .collect()
    }

    /// Each GIF's size in bytes, estimated from a few frames drawn first. It
    /// fails with reason `"gpu"` when they can't be drawn or read
    pub async fn estimate(&self) -> Result<Vec<f64>, JsValue> {
        self.start_work()?;
        let mut sizes = Vec::new();
        for file in 0..self.overlays.len() {
            let size = self.estimate_file(file).await;
            match size {
                Ok(size) => sizes.push(size as f64),
                Err(error) => {
                    self.busy.set(false);
                    return Err(error);
                }
            }
        }
        self.busy.set(false);
        Ok(sizes)
    }

    /// Adds the next frame and returns `{ file, frame, bytes, done }`:
    /// which GIF and how many of its frames are written, the bytes written
    /// since last time when there are enough to hand over, and whether the
    /// GIF is finished, its last bytes handed over. Undefined after the last
    /// GIF. Wait for each before asking for the next. Fails with reason
    /// `"gpu"` when a frame can't be drawn or read
    pub async fn next(&self) -> Result<JsValue, JsValue> {
        self.start_work()?;
        let step = self.step().await;
        self.busy.set(false);
        step
    }
}

impl GifsRead {
    fn start_work(&self) -> Result<(), JsValue> {
        if self.busy.replace(true) {
            return Err(JsError::new("a frame is being read; wait for it first").into());
        }
        Ok(())
    }

    fn caption_for(&self, file: usize) -> Caption<'_> {
        Caption {
            bundle: &self.bundle,
            overlays: &self.overlays[file],
            options: &self.options,
            labels: &self.labels,
        }
    }

    fn clip(&self, file: usize) -> Result<GifClip<Vec<u8>>, JsValue> {
        GifClip::new(
            &self.gpu,
            &self.renderer,
            &self.caption_for(file),
            self.mesh.clone(),
            &self.look,
            &self.motion,
            self.gif,
            Vec::new(),
        )
        .map_err(gpu)
    }

    async fn estimate_file(&self, file: usize) -> Result<u64, JsValue> {
        let caption = self.caption_for(file);
        let mut clip = self.clip(file)?;
        let samples = clip.samples(SAMPLE_PAIRS);
        let mut read: Vec<Frame> = Vec::with_capacity(samples.len());
        for &index in &samples {
            let changed = clip.draw_sample(&self.gpu, &self.renderer, &caption, index);
            let last = read.last().filter(|_| !changed).cloned();
            let frame = match last {
                Some(frame) => frame,
                None => clip
                    .target()
                    .read_back_async(&self.gpu, next_task)
                    .await
                    .map_err(|error| gpu(error.into()))?,
            };
            read.push(frame);
        }
        clip.estimate(&samples, &read, &caption).map_err(gpu)
    }

    async fn step(&self) -> Result<JsValue, JsValue> {
        let taken = self.writing.borrow_mut().take();
        let mut writing = match taken {
            Some(writing) => writing,
            None => {
                let file = self.next.get();
                if file >= self.overlays.len() {
                    return Ok(JsValue::UNDEFINED);
                }
                self.next.set(file + 1);
                Writing {
                    file,
                    clip: self.clip(file)?,
                    frame: 0,
                }
            }
        };
        let caption = self.caption_for(writing.file);
        if let Some(needs_read) = writing.clip.advance(&self.gpu, &self.renderer, &caption) {
            let read = match needs_read {
                true => Some(
                    writing
                        .clip
                        .target()
                        .read_back_async(&self.gpu, next_task)
                        .await
                        .map_err(|error| gpu(error.into()))?,
                ),
                false => None,
            };
            writing.clip.push(read, &caption).map_err(gpu)?;
            writing.frame += 1;
        }
        let (file, frame) = (writing.file, writing.frame);
        if frame < writing.clip.len() {
            let written = writing.clip.get_mut();
            let bytes = (written.len() >= CHUNK).then(|| std::mem::take(written));
            *self.writing.borrow_mut() = Some(writing);
            return Ok(step(file, frame, bytes, false));
        }
        let rest = writing.clip.finish().map_err(gpu)?;
        Ok(step(file, frame, Some(rest), true))
    }
}

fn gpu(error: ExportError) -> JsValue {
    failure("gpu", error)
}

fn step(file: usize, frame: usize, bytes: Option<Vec<u8>>, done: bool) -> JsValue {
    let object = Object::new();
    let set = |key: &str, value: JsValue| {
        let _ = Reflect::set(&object, &key.into(), &value);
    };
    set("file", (file as u32).into());
    set("frame", (frame as u32).into());
    set(
        "bytes",
        bytes.map_or(JsValue::UNDEFINED, |bytes| {
            Uint8Array::from(bytes.as_slice()).into()
        }),
    );
    set("done", done.into());
    object.into()
}
