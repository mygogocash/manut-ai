//! Saved terminal scripts are the person's typing. Check the complete list before creating even the first shell.
use serde::Deserialize;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Mode {
    Sequence,
    Split,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Launch {
    pub commands: Vec<String>,
    pub mode: Mode,
    pub index: usize,
}

pub(crate) fn check(commands: &[String], mode: Mode) -> Result<(), String> {
    let max = if matches!(mode, Mode::Split) { 4 } else { 20 };
    if commands.is_empty()
        || commands.len() > max
        || commands.iter().any(|c| {
            c.trim().is_empty()
                || c.chars().count() > 2_000
                || c.chars().any(|ch| ch.is_control() && ch != '\t')
        })
    {
        return Err("terminal_script_invalid".into());
    }
    for command in commands {
        if let Some(agent) = crate::lane_scripts::agent_refusal(command) {
            return Err(format!("terminal_script_agent:{agent}"));
        }
    }
    Ok(())
}

/// Both the real shell command and its recording process factory pass this boundary. The complete list is checked
/// for every pane, so a direct invocation cannot hide a refused later command behind a safe first one.
pub(crate) fn start_with<T>(
    launch: &Launch,
    start: impl FnOnce(String) -> Result<T, String>,
) -> Result<T, String> {
    check(&launch.commands, launch.mode)?;
    let commands = match launch.mode {
        Mode::Sequence if launch.index == 0 => launch.commands.as_slice(),
        Mode::Split => std::slice::from_ref(
            launch
                .commands
                .get(launch.index)
                .ok_or("terminal_script_invalid")?,
        ),
        _ => return Err("terminal_script_invalid".into()),
    };
    start(format!("{}\r", commands.join("\r")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn terminal_script_refused_run_never_starts_any_process() {
        for command in [
            "pi",
            "omo",
            "claude --dangerously-skip-permissions",
            "codex --yolo",
            "env X=ok sh -c 'pi'",
            "gemini -y",
            "cursor-agent -f",
            "grok --always-approve",
            "omp --auto-approve",
            "codex resume saved --askForApproval=never",
        ] {
            for mode in [Mode::Sequence, Mode::Split] {
                let starts = RefCell::new(Vec::new());
                let launch = Launch {
                    commands: vec!["echo safe".into(), command.into()],
                    mode,
                    index: 0,
                };
                let result = start_with(&launch, |typed| {
                    starts.borrow_mut().push(typed);
                    Ok(1)
                });
                assert!(
                    starts.borrow().is_empty(),
                    "{command}: a refused script created a process"
                );
                assert!(
                    result
                        .as_ref()
                        .is_err_and(|e| e.starts_with("terminal_script_agent:")),
                    "{command}: {result:?}"
                );
            }
        }
    }

    #[test]
    fn terminal_script_typing_is_ordered_and_split_checks_every_command() {
        let starts = RefCell::new(Vec::new());
        let mut launch = Launch {
            commands: vec!["printf first".into(), "printf second".into()],
            mode: Mode::Sequence,
            index: 0,
        };
        start_with(&launch, |s| {
            starts.borrow_mut().push(s);
            Ok(())
        })
        .unwrap();
        launch.mode = Mode::Split;
        for index in 0..2 {
            launch.index = index;
            start_with(&launch, |s| {
                starts.borrow_mut().push(s);
                Ok(())
            })
            .unwrap();
        }
        assert_eq!(
            *starts.borrow(),
            [
                "printf first\rprintf second\r",
                "printf first\r",
                "printf second\r"
            ]
        );
        launch.index = 2;
        assert!(start_with::<()>(&launch, |_| panic!("invalid slot started")).is_err());
    }

    #[test]
    fn terminal_script_save_refuses_with_only_the_agent_label() {
        for (command, label) in [("pi", "pi"), ("codex --yolo", "Codex")] {
            assert_eq!(
                check(&[command.into()], Mode::Sequence),
                Err(format!("terminal_script_agent:{label}"))
            );
        }
    }

    #[test]
    fn terminal_script_rejects_controls_empty_and_oversized_lists() {
        for commands in [
            vec![],
            vec!["".into()],
            vec!["echo ok\rpi".into()],
            vec!["x".repeat(2001)],
            vec!["pwd".into(); 21],
        ] {
            assert!(check(&commands, Mode::Sequence).is_err());
        }
        assert!(check(&vec!["pwd".into(); 5], Mode::Split).is_err());
    }
}
