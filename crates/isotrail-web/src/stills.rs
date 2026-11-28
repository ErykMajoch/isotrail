use std::cell::Cell;
use std::rc::Rc;

use isotrail_bundle::SceneBundle;
use isotrail_export::{DrawnStill, Still, check_gif_look, encode_png};
use isotrail_options::animation::warn_untimed;
use isotrail_options::data::TimesArg;
use isotrail_options::encoding::Clip;
use isotrail_options::frame::Shape;
use isotrail_options::sun::hike_sun;
use isotrail_options::theme::theme_from_text;
use isotrail_options::{RenderOptions, Settings, Typed, heard_while};
use isotrail_render::{
    Aim, Fitted, Gpu, Look, Mesher, Motion, Overlays, SunState, TerrainMesh, TerrainRenderer,
    Theme, mesh_within,
};
use js_sys::Uint8Array;
use wasm_bindgen::prelude::*;

use crate::export::next_task;
use crate::viewer::{Viewer, failure};

/// Where the warnings `isotrail render` prints about its options come from
pub(crate) const OPTIONS: &[&str] = &["isotrail_options"];

#[wasm_bindgen]
impl Viewer {
    /// The stills `isotrail render` writes for this scene with `options`, a
    /// JSON object keyed by the flags' long names, ready to `next`. `palette`
    /// and `theme` hold the text of the files the options name. A still over
    /// `max_pixels` is refused. Data options are left out: the scene is
    /// already built. Fails with reason `"usage"` for options the tool would
    /// refuse, `"gpu"` for a still the GPU can't draw and `"memory"` for one
    /// over `max_pixels`
    pub fn stills(
        &self,
        options: &str,
        palette: Option<String>,
        theme: Option<String>,
        max_pixels: f64,
    ) -> Result<StillsRead, JsValue> {
        let files = Files {
            palette: palette.as_deref(),
            theme: theme.as_deref(),
        };
        let (planned, warnings) = heard_while(OPTIONS, || {
            self.plan(options, &files, max_pixels, Output::Png)
        });
        let plan = planned?;
        Ok(StillsRead {
            gpu: self.gpu.clone(),
            renderer: self.renderer.clone(),
            bundle: plan.bundle,
            mesher: plan.mesher,
            mesh: plan.mesh,
            aim: plan.aim,
            sun: plan.sun,
            look: plan.look,
            scale: plan.render.scale,
            names: plan.names,
            overlays: plan.overlays,
            warnings,
            caption: plan.caption,
            next: Cell::new(0),
            busy: Cell::new(false),
        })
    }
}

pub(crate) struct Files<'a> {
    pub palette: Option<&'a str>,
    pub theme: Option<&'a str>,
}

/// What kind of files are made
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Output {
    Png,
    Gif,
}

/// What `isotrail render` settles before it draws
pub(crate) struct Plan {
    pub render: RenderOptions,
    pub theme: Theme,
    pub bundle: Rc<SceneBundle>,
    pub mesher: Box<dyn Mesher>,
    pub mesh: TerrainMesh,
    pub look: Look,
    pub aim: Aim,
    pub sun: SunState,
    /// The clip's, for a GIF
    pub motion: Option<Motion>,
    pub names: Vec<String>,
    pub overlays: Vec<Overlays>,
    pub caption: Option<String>,
}

impl Viewer {
    /// `isotrail render`'s steps up to the drawing, in its order
    pub(crate) fn plan(
        &self,
        options: &str,
        files: &Files,
        max_pixels: f64,
        output: Output,
    ) -> Result<Plan, JsValue> {
        let usage = |error: anyhow::Error| failure("usage", format!("{error:#}"));
        let render: RenderOptions = Settings::from_json(options, "the options")
            .and_then(|settings| settings.options())
            .map_err(usage)?;
        let shapes = render.frame.listed_shapes(&render.aspect).map_err(usage)?;
        let framings = render
            .frame
            .framings(&shapes, render.scale)
            .map_err(usage)?;
        let mut motion = match output {
            Output::Png => None,
            Output::Gif => Some(render.animation.motion(true).map_err(usage)?),
        };
        let clip = motion.map(|_| Clip::Gif);
        render
            .encoding
            .check(clip, render.scale, &Typed::default())
            .map_err(usage)?;
        let scale = match motion {
            Some(motion) => render.encoding.gif(render.scale, motion.timeline.fps).scale,
            None => render.scale,
        };
        self.fits(&shapes, &framings, scale, max_pixels)?;
        render.overlay.check().map_err(usage)?;
        let theme = match render.theme.path() {
            Some(path) => {
                let name = path.display().to_string();
                let text = files
                    .theme
                    .ok_or_else(|| failure("usage", format!("the theme {name} wasn't given")))?;
                theme_from_text(&name, text).map_err(usage)?
            }
            None => Theme::default(),
        };
        let mesher = render
            .look
            .mesher(&Typed::default(), render.scene.terrain(&theme));
        let palette = render.look.palette_with(files.palette).map_err(usage)?;
        let look = render.scene.apply(render.look.look_with(&theme, palette));
        if output == Output::Gif {
            check_gif_look(&look).map_err(|error| failure("usage", error))?;
        }
        let mut bundle = self.bundle.clone();
        if let Some(exaggeration) = render.exaggeration {
            Rc::make_mut(&mut bundle).grid.exaggeration = exaggeration;
        }
        let conditions = render.scene.conditions(&theme);
        let sun = hike_sun(&bundle, render.look.time, &conditions).map_err(usage)?;
        let aim = render.frame.aim();
        if let Some(motion) = &mut motion {
            let held = render.look.time.is_some() || render.scene.holds_sun();
            motion.sun = held.then_some(sun);
            motion.conditions = conditions;
            motion.aim = aim;
            motion.pacing = theme.pacing;
        }
        let text = render.overlay.text(&bundle, &theme.labels).map_err(usage)?;
        let built_in = render.overlay.built_in_text(&bundle, &theme.labels);
        let themed = built_in.as_ref().zip(render.theme.path());
        let style = render.overlay.style(&theme, look.route.colour);
        let fitted = shapes
            .iter()
            .zip(&framings)
            .map(|(shape, framing)| {
                render
                    .overlay
                    .fit(&text, themed, &shape.label(), framing, render.scale, &style)
            })
            .collect::<anyhow::Result<Vec<_>>>()
            .map_err(usage)?;
        if let Some(motion) = &motion {
            let said = render.data.times == TimesArg::None;
            warn_untimed(motion, &bundle, theme.pacing, said);
        }
        let dropped = fitted.iter().any(Fitted::credit_dropped);
        let caption = render.overlay.caption_credit(&bundle, dropped);
        let mesh = mesh_within(mesher.as_ref(), &bundle, self.gpu.max_buffer_size())
            .map_err(|error| failure("gpu", error))?;
        Ok(Plan {
            theme,
            bundle,
            mesher,
            mesh,
            look,
            aim,
            sun,
            motion,
            names: shapes.iter().map(Shape::file_label).collect(),
            overlays: fitted.into_iter().map(|fit| fit.overlays).collect(),
            caption,
            render,
        })
    }

    /// Refuses an image the GPU can't draw or the page can't hold, before
    /// any work. `scale` is the output's
    fn fits(
        &self,
        shapes: &[Shape],
        framings: &[isotrail_render::Framing],
        scale: u32,
        max_pixels: f64,
    ) -> Result<(), JsValue> {
        let largest = self.gpu.device().limits().max_texture_dimension_2d;
        for (shape, framing) in shapes.iter().zip(framings) {
            let label = shape.label();
            let (drawn_w, drawn_h) = (framing.width, framing.height);
            if drawn_w > largest || drawn_h > largest {
                return Err(failure(
                    "gpu",
                    format!(
                        "the {label} image is drawn at {drawn_w} x {drawn_h} pixels, and this \
                         GPU draws at most {largest} x {largest}; try a higher --scale or a \
                         smaller --size"
                    ),
                ));
            }
            let (width, height) = (drawn_w * scale, drawn_h * scale);
            if f64::from(width) * f64::from(height) > max_pixels {
                return Err(failure(
                    "memory",
                    format!(
                        "the {label} image would be {width} x {height} pixels, more than this \
                         device can hold, which is {} million; try a lower --scale or a smaller \
                         --size",
                        millions(max_pixels)
                    ),
                ));
            }
        }
        Ok(())
    }
}

/// `33.5`, or `8` for a whole number
fn millions(pixels: f64) -> String {
    let millions = (pixels / 100_000.0).floor() / 10.0;
    if millions.fract() == 0.0 {
        format!("{millions:.0}")
    } else {
        format!("{millions:.1}")
    }
}

/// The finished stills, drawn and read one at a time
#[wasm_bindgen]
pub struct StillsRead {
    gpu: Gpu,
    renderer: Rc<TerrainRenderer>,
    bundle: Rc<SceneBundle>,
    mesher: Box<dyn Mesher>,
    mesh: TerrainMesh,
    aim: Aim,
    sun: SunState,
    look: Look,
    scale: u32,
    names: Vec<String>,
    overlays: Vec<Overlays>,
    warnings: Vec<String>,
    caption: Option<String>,
    next: Cell<usize>,
    busy: Cell<bool>,
}

#[wasm_bindgen]
impl StillsRead {
    /// Each still's part of the file name, as `isotrail render` names the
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

    /// The data credit for a caption, when the stills leave it out, as
    /// asked or because it didn't fit
    #[wasm_bindgen(getter)]
    pub fn caption(&self) -> Option<String> {
        self.caption.clone()
    }

    /// The next still as a PNG file's bytes, or undefined after the last.
    /// Wait for each before asking for the next. Fails with reason `"gpu"`
    /// when it can't be drawn or read
    pub async fn next(&self) -> Result<JsValue, JsValue> {
        let index = self.next.get();
        let Some(overlays) = self.overlays.get(index) else {
            return Ok(JsValue::UNDEFINED);
        };
        if self.busy.replace(true) {
            return Err(JsError::new("a still is being read; wait for it first").into());
        }
        let png = self.png(overlays).await;
        self.busy.set(false);
        if png.is_ok() {
            self.next.set(index + 1);
        }
        png
    }
}

impl StillsRead {
    async fn png(&self, overlays: &Overlays) -> Result<JsValue, JsValue> {
        let gpu = |error| failure("gpu", error);
        let drawn = DrawnStill::draw(
            &self.gpu,
            &self.renderer,
            &self.bundle,
            self.mesh.clone(),
            &overlays.diorama_framing(),
            &self.aim,
            &self.sun,
            &self.look,
        )
        .map_err(gpu)?;
        let frame = drawn.read_async(&self.gpu, next_task).await.map_err(gpu)?;
        drop(drawn);
        let still = Still {
            bundle: &self.bundle,
            mesher: self.mesher.as_ref(),
            overlays,
            aim: &self.aim,
            sun: &self.sun,
            look: &self.look,
        };
        let image = still.finish(frame, self.scale).map_err(gpu)?;
        let mut png = Vec::new();
        encode_png(&image, &mut png).map_err(gpu)?;
        drop(image);
        Ok(Uint8Array::from(png.as_slice()).into())
    }
}
