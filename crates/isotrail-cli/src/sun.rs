use chrono::NaiveTime;
pub use isotrail_options::sun::hike_sun;

use crate::bundle::{DataArgs, TimesArg};
use crate::render::Source;
use crate::usage;
#[cfg(test)]
use isotrail_options::parse_time;

/// Refuses `--time` before any work when the scene will have no date
pub(crate) fn check_time(
    time: Option<NaiveTime>,
    source: &Source,
    data: &DataArgs,
) -> anyhow::Result<()> {
    if time.is_none() {
        return Ok(());
    }
    if !source.is_bundle() {
        check_dated(time, data)?;
    }
    if !source.has_times() {
        return Err(usage(
            "--time needs a track with times, to know which day to light",
        ));
    }
    Ok(())
}

/// Refuses `--time` with `--times none`, which leaves out the date it needs
pub(crate) fn check_dated(time: Option<NaiveTime>, data: &DataArgs) -> anyhow::Result<()> {
    if time.is_some() && data.times == TimesArg::None {
        return Err(usage(
            "--time needs the hike's date, which --times none leaves out; place the sun with --sun instead",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_hours_and_minutes() {
        assert_eq!(
            parse_time("20:30"),
            NaiveTime::from_hms_opt(20, 30, 0).ok_or(String::new())
        );
        assert_eq!(
            parse_time("07:05"),
            NaiveTime::from_hms_opt(7, 5, 0).ok_or(String::new())
        );
        for bad in ["24:00", "20:30:15", "20h30", "8pm", "2025-06-14 20:30", ""] {
            assert!(parse_time(bad).is_err(), "{bad}");
        }
    }
}
