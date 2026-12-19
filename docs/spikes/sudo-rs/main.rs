//! Non-executing, single-file policy experiment. No credentials are changed.
#![forbid(unsafe_code)]
#![allow(dead_code, unused_imports, unused_macros, unexpected_cfgs)]
#[macro_use]
mod gettext;
mod defaults;
mod sudoers;

mod log {
    pub use std::eprintln as auth_warn;
}
mod sudo {
    pub const PATH_DEFAULT: &str = "/usr/bin";
}
mod exec {
    use super::common::*;
    include!("umask.rs");
}
mod common {
    use std::{
        ffi::OsStr,
        fmt::{self, Write},
        path::PathBuf,
    };
    include!("common/values.rs");
    mod path;
    mod string;
    pub use path::SudoPath;
    pub use string::SudoString;
    #[derive(Debug)]
    pub enum Error {
        PathValidation(PathBuf),
        StringValidation(String),
        UserNotFound(String),
    }
    impl fmt::Display for Error {
        fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
            write!(f, "{self:?}")
        }
    }
    pub mod resolve {
        use std::{
            fs, io,
            path::{Path, PathBuf},
        };
        include!("common/canonical.rs");
        // Editor selection / list display are not used by check().
        pub fn is_valid_executable(_: &Path) -> bool {
            false
        }
        pub fn resolve_path(_: &Path, _: &str) -> Option<PathBuf> {
            None
        }
        pub struct CurrentUser;
        impl CurrentUser {
            pub fn resolve() -> Result<crate::system::User, ()> {
                Err(())
            }
        }
    }
}
mod system {
    pub mod interface;
    use crate::common::SudoString;
    use interface::{GroupId, UserId};
    use std::{ffi::CStr, fs, io, path::PathBuf};
    fn bad_record() -> io::Error {
        io::Error::other("invalid passwd/group record")
    }
    pub type Hostname = str;
    pub mod audit {
        use std::{fs::File, io, path::Path};
        pub fn secure_open_sudoers(_: &Path) -> io::Result<File> {
            Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "probe does not load included files",
            ))
        }
    }
    #[derive(PartialEq)]
    pub struct User {
        pub uid: UserId,
        pub gid: GroupId,
        pub name: SudoString,
        pub groups: Vec<GroupId>,
        pub home: PathBuf,
    }
    impl User {
        fn lookup(matches: impl Fn(&str, UserId) -> bool) -> io::Result<Option<Self>> {
            for row in fs::read_to_string("/etc/passwd")?.lines() {
                let f: Vec<_> = row.split(':').collect();
                let [name, _, uid, gid, _, home, _] = f[..] else {
                    return Err(bad_record());
                };
                let uid = uid.parse().map_err(|_| bad_record())?;
                if !matches(name, uid) {
                    continue;
                }
                let gid = gid.parse().map_err(|_| bad_record())?;
                let mut groups = vec![gid];
                for (group, members) in Group::entries()? {
                    if members.split(',').any(|m| m == name) {
                        groups.push(group.gid);
                    }
                }
                return Ok(Some(Self {
                    uid,
                    gid,
                    groups,
                    name: SudoString::new(name.into()).map_err(|_| bad_record())?,
                    home: home.into(),
                }));
            }
            Ok(None)
        }
        pub fn from_name(name: &CStr) -> io::Result<Option<Self>> {
            Self::lookup(|n, _| n.as_bytes() == name.to_bytes())
        }
        pub fn from_uid(uid: UserId) -> io::Result<Option<Self>> {
            Self::lookup(|_, id| id == uid)
        }
    }
    pub struct Group {
        pub gid: GroupId,
        pub name: Option<String>,
    }
    impl Group {
        fn entries() -> io::Result<Vec<(Self, String)>> {
            fs::read_to_string("/etc/group")?
                .lines()
                .map(|row| {
                    let f: Vec<_> = row.split(':').collect();
                    let [name, _, gid, members] = f[..] else {
                        return Err(bad_record());
                    };
                    Ok((
                        Self {
                            gid: gid.parse().map_err(|_| bad_record())?,
                            name: Some(name.into()),
                        },
                        members.into(),
                    ))
                })
                .collect()
        }
        pub fn from_name(name: &CStr) -> io::Result<Option<Self>> {
            Ok(Self::entries()?
                .into_iter()
                .map(|(g, _)| g)
                .find(|g| g.name.as_deref().map(str::as_bytes) == Some(name.to_bytes())))
        }
        pub fn from_gid(gid: GroupId) -> io::Result<Option<Self>> {
            Ok(Self::entries()?
                .into_iter()
                .map(|(g, _)| g)
                .find(|g| g.gid == gid))
        }
    }
}

use std::{env, fs::File, path::Path, process::ExitCode};
use system::User;

fn probe() -> Result<ExitCode, Box<dyn std::error::Error>> {
    let mut args = env::args_os().skip(1);
    let usage = "usage: policy-probe FILE USER /absolute/command [ARG ...]";
    let file = args.next().ok_or(usage)?;
    let user = args.next().ok_or(usage)?;
    let cmd = args.next().ok_or(usage)?;
    if !Path::new(&cmd).is_absolute() {
        return Err(usage.into());
    }
    let (mut policy, diagnostics) = sudoers::Sudoers::read(File::open(&file)?, &file)?;
    if !diagnostics.is_empty() {
        for e in diagnostics {
            eprintln!("{}", e.message);
        }
        println!("invalid");
        return Ok(ExitCode::from(2));
    }
    let name = std::ffi::CString::new(user.as_encoded_bytes())?;
    let caller = User::from_name(&name)?.ok_or("unknown policy user")?;
    let root = User::from_uid(system::interface::UserId::ROOT)?.ok_or("missing root user")?;
    let group = system::Group::from_gid(root.gid)?.ok_or("missing target group")?;
    let args: Vec<_> = args.collect();
    let result = policy.check(
        &caller,
        "slicc",
        sudoers::Request {
            user: &root,
            group: &group,
            command: Path::new(&cmd),
            arguments: &args,
        },
    );
    if matches!(result.authorization(), sudoers::Authorization::Allowed(..)) {
        println!("allow");
        Ok(ExitCode::SUCCESS)
    } else {
        println!("deny");
        Ok(ExitCode::FAILURE)
    }
}
fn main() -> ExitCode {
    probe().unwrap_or_else(|e| {
        eprintln!("{e}");
        ExitCode::from(2)
    })
}
