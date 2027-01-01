use kido_arm64_core::cpu::Cpu;
use kido_arm64_core::gic::GicV2;
use kido_arm64_core::SystemBus;
const SIZE: usize = 0x2_0000;
static mut STATE: [u8; 1024] = [0; 1024];
static mut RAM: [u8; SIZE] = [0; SIZE];
struct Bus(GicV2);
#[allow(static_mut_refs)]
impl SystemBus for Bus {
    fn ram_base(&self) -> u64 {
        0x4000_0000
    }
    fn ram(&self) -> &[u8] {
        unsafe { &RAM }
    }
    fn ram_mut(&mut self) -> &mut [u8] {
        unsafe { &mut RAM }
    }
    fn mmio_read(&mut self, _: u64, _: usize) -> u64 {
        0
    }
    fn mmio_write(&mut self, _: u64, _: usize, _: u64) {}
    fn gic(&self) -> &GicV2 {
        &self.0
    }
    fn gic_mut(&mut self) -> &mut GicV2 {
        &mut self.0
    }
}
#[no_mangle]
pub extern "C" fn state() -> *const u8 {
    &raw const STATE as *const u8
}
#[no_mangle]
pub extern "C" fn ram() -> *const u8 {
    &raw const RAM as *const u8
}
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn step() {
    let s = unsafe { &mut STATE };
    let g = |s: &[u8], o: usize| u64::from_le_bytes(s[o..o + 8].try_into().unwrap());
    let mut c = Cpu::new();
    c.pstate = g(s, 280);
    c.sys.cpacr_el1 = 3 << 20;
    for r in 0..31 {
        c.x[r] = g(s, r * 8);
    }
    c.write_sp(g(s, 264));
    c.pc = g(s, 272);
    for r in 0..32 {
        c.v[r] = u128::from_le_bytes(s[288 + r * 16..304 + r * 16].try_into().unwrap());
    }
    c.insn_count = g(s, 800);
    c.step_batch(&mut Bus(GicV2::new()), 1);
    for r in 0..31 {
        s[r * 8..r * 8 + 8].copy_from_slice(&c.x[r].to_le_bytes());
    }
    for o in [248, 256, 264] {
        s[o..o + 8].copy_from_slice(&c.read_sp().to_le_bytes());
    }
    s[272..280].copy_from_slice(&c.pc.to_le_bytes());
    s[280..288].copy_from_slice(&c.pstate.to_le_bytes());
    for r in 0..32 {
        s[288 + r * 16..304 + r * 16].copy_from_slice(&c.v[r].to_le_bytes());
    }
    s[800..808].copy_from_slice(&c.insn_count.to_le_bytes());
}
