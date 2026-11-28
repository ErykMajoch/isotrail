use isotrail_bundle::SceneBundle;
use isotrail_options::theme::theme_from_text;
use isotrail_options::{RenderOptions, Settings, Shell};
use isotrail_options::{data::SeasonArg, look::palette_from_text};

use crate::Failure;

/// The options read and checked as a build reads them, with the tool's
/// messages and the page's own refusals
pub fn read_options(options: &str) -> Result<RenderOptions, Failure> {
    let render = Settings::from_json(options, "the options")
        .and_then(|settings| settings.options())
        .map_err(|error| Failure::new("usage", format!("{error:#}")))?;
    if render.data.offline {
        return Err(Failure::new(
            "usage",
            "offline in the options: a page has no cache folder to build from",
        ));
    }
    if render.data.cache_dir.get().is_some() {
        return Err(Failure::new(
            "usage",
            "cache-dir in the options: a page has no cache folder",
        ));
    }
    Ok(render)
}

/// Checks a palette file's contents, named `name` in the message
pub fn check_palette(name: &str, text: &str) -> Result<(), Failure> {
    palette_from_text(name, text)
        .map(drop)
        .map_err(|error| Failure::new("usage", error.to_string()))
}

/// Checks a theme file's contents, named `name` in the message
pub fn check_theme(name: &str, text: &str) -> Result<(), Failure> {
    theme_from_text(name, text)
        .map(drop)
        .map_err(|error| Failure::new("usage", error.to_string()))
}

/// The scene file with the options that also change a finished scene applied,
/// as `isotrail render` applies them to one: `exaggeration`, `season` and
/// `no-weather`. Options that need the GPX file are refused
pub fn adjust(scene: &[u8], options: &str) -> Result<Vec<u8>, Failure> {
    let render = read_options(options)?;
    render
        .data
        .refuse_with_bundle()
        .map_err(|error| Failure::new("usage", error.to_string()))?;
    let unchanged = render.exaggeration.is_none()
        && !render.data.no_weather
        && matches!(render.data.season, SeasonArg::Auto);
    if unchanged {
        return Ok(scene.to_vec());
    }
    let damaged = |error: isotrail_bundle::BundleError| {
        Failure::new("input", format!("can't read the scene file: {error}"))
    };
    let mut bundle = SceneBundle::from_bytes(scene).map_err(damaged)?;
    render.data.apply_to(&mut bundle);
    if let Some(exaggeration) = render.exaggeration {
        bundle.grid.exaggeration = exaggeration;
    }
    bundle.to_bytes().map_err(damaged)
}

/// The `isotrail render` lines and the config file that give the page's
/// stills, for options as the page holds them
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Command {
    /// The line with every setting
    pub lines: Lines,
    /// The line that reads the settings from the config file
    pub with_config: Lines,
    /// Whether Windows PowerShell 5.1 passes every word of the PowerShell
    /// line as written, as PowerShell 7 does
    pub windows_powershell: bool,
    pub config: String,
}

/// One line for each shell
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lines {
    pub sh: String,
    pub powershell: String,
}

/// The name the config file is saved as
pub const CONFIG_FILE: &str = "config.toml";

/// The command for these options, with `input` for the GPX file and
/// `output` for a file other than the usual PNG, such as `walk.gif`
pub fn command(options: &str, input: &str, output: Option<&str>) -> Result<Command, Failure> {
    let settings = Settings::from_json(options, "the options")
        .map_err(|error| Failure::new("usage", format!("{error:#}")))?;
    let with_config = |shell: Shell| {
        let output = output.map_or_else(String::new, |output| {
            format!(" -o {}", shell.quoted(output))
        });
        format!(
            "isotrail render {}{output} --config {CONFIG_FILE}",
            shell.quoted(input)
        )
    };
    Ok(Command {
        lines: Lines {
            sh: settings.command_line(input, output, Shell::Sh),
            powershell: settings.command_line(input, output, Shell::PowerShell),
        },
        with_config: Lines {
            sh: with_config(Shell::Sh),
            powershell: with_config(Shell::PowerShell),
        },
        windows_powershell: settings.passes_in_windows_powershell(input, output),
        config: settings.config_toml(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_command_reads_the_options_as_the_tool_does() {
        let made = command(
            r#"{"aspect": ["story", "wide"], "title": "Tom's walk", "theme": "pl.toml"}"#,
            "My walk.gpx",
            None,
        )
        .unwrap();
        assert_eq!(
            made.lines.sh,
            r"isotrail render 'My walk.gpx' --aspect story,wide --theme pl.toml --title 'Tom'\''s walk'"
        );
        assert_eq!(
            made.lines.powershell,
            "isotrail render 'My walk.gpx' --aspect story,wide --theme pl.toml --title 'Tom''s walk'"
        );
        assert!(made.windows_powershell);
        assert_eq!(
            made.with_config.sh,
            "isotrail render 'My walk.gpx' --config config.toml"
        );
        assert_eq!(
            made.config,
            "[render]\naspect = [\"story\", \"wide\"]\ntheme = \"pl.toml\"\ntitle = \"Tom's walk\"\n"
        );
        let refused = command(r#"{"scale": 17}"#, "walk.gpx", None).unwrap_err();
        assert_eq!(refused.reason, "usage");
        assert_eq!(
            refused.message,
            "scale in the options: expected a whole number from 1 to 16"
        );
    }

    #[test]
    fn a_gif_is_named_on_each_line() {
        let made = command(r#"{"orbit": 0}"#, "My walk.gpx", Some("My walk.gif")).unwrap();
        assert_eq!(
            made.lines.sh,
            "isotrail render 'My walk.gpx' -o 'My walk.gif' --orbit 0"
        );
        assert_eq!(
            made.with_config.powershell,
            "isotrail render 'My walk.gpx' -o 'My walk.gif' --config config.toml"
        );
        assert_eq!(made.config, "[render]\norbit = 0\n");
    }
}
