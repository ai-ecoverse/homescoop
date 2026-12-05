// A hook-only service has no password conversation. All terminal/askpass
// paths explicitly fail; never substitute empty input or a default password.
use super::{PamError, PamResult, securemem::PamBuffer};
use std::{io, marker::PhantomData, time::Duration};

pub(super) enum Hidden<T> {
    No,
    Yes(T),
    WithFeedback(T),
}
pub(super) struct Terminal<'a>(PhantomData<&'a ()>);
impl Terminal<'_> {
    pub fn open_tty() -> PamResult<Self> {
        Err(PamError::InteractionRequired)
    }
    pub fn open_stdie() -> io::Result<Self> {
        Err(io::ErrorKind::Unsupported.into())
    }
    pub fn open_askpass() -> PamResult<Self> {
        Err(PamError::InteractionRequired)
    }
    pub fn bell(&mut self) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
    pub fn prompt(&mut self, _: &str) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
    pub fn read_input(
        &mut self,
        _: &str,
        _: Option<Duration>,
        _: Hidden<()>,
    ) -> PamResult<PamBuffer> {
        Err(PamError::InteractionRequired)
    }
}
