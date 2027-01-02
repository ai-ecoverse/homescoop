//! Isolated sudo-rs PAM client. Never executes a command or switches users.
#![allow(dead_code, unused_imports, unused_macros, unexpected_cfgs)]
#[macro_use]
mod gettext;
mod pam;
mod cutils {
    use std::ffi::{CStr, c_char, c_long};
    include!("cutils-probe.rs");
}
mod system {
    pub mod signal {
        use crate::cutils::cerr;
        use std::{ffi::c_int, io, mem::MaybeUninit};
        type SignalNumber = c_int;
        pub mod consts {
            pub use libc::{SIGINT, SIGQUIT};
        }
        include!("sigset-probe.rs");
    }
    pub mod term {
        // This harness runs without a terminal. init_pam accepts a missing tty.
        pub fn current_tty_name() -> std::io::Result<String> {
            Err(std::io::ErrorKind::NotFound.into())
        }
    }
}
mod common {
    pub mod context {
        pub enum LaunchType {
            Direct,
            Login,
            Shell,
        }
    }
    pub mod error {
        use crate::pam::PamError;
        #[derive(Debug)]
        pub enum Error {
            Pam(PamError),
            MaxAuthAttempts(u16),
            InteractionRequired,
        }
        impl From<PamError> for Error {
            fn from(e: PamError) -> Self {
                Self::Pam(e)
            }
        }
    }
}
mod log {
    pub use std::eprintln as dev_info;
    pub use std::eprintln as user_warn;
}
mod sudo {
    mod pam;
    pub fn trial() -> Result<(), super::common::error::Error> {
        use crate::common::context::LaunchType;
        use pam::*;
        // Fixed test identity, verified against the real uid by the C provider.
        let user = "cone";
        let mut ctx = init_pam(InitPamArgs {
            launch: LaunchType::Direct,
            use_askpass: false,
            use_stdin: false,
            bell: false,
            non_interactive: false,
            password_feedback: false,
            password_timeout: None,
            auth_prompt: None,
            auth_user: user,
            requesting_user: user,
            target_user: user,
            hostname: "slicc",
        })?;
        assert!(ctx.validate_account().is_err());
        assert!(ctx.open_session().is_err());
        attempt_authenticate(&mut ctx, user, false, 1)?;
        ctx.validate_account_or_change_auth_token()?;
        assert!(ctx.change_auth_token(false).is_err());
        assert!(ctx.set_user("root").is_err());
        ctx.credentials_reinitialize()?;
        let env = pre_exec(&mut ctx, user)?; // PAM session setup, NOT exec(2)
        assert!(env.is_empty());
        ctx.close_session();
        Ok(())
    }
}
fn main() -> std::process::ExitCode {
    match sudo::trial() {
        Ok(()) => {
            println!("PAM session OK (no exec)");
            std::process::ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e:?}");
            std::process::ExitCode::FAILURE
        }
    }
}
