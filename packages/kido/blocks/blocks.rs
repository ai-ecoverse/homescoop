use kido_arm64_core::cpu::{Cpu, PSTATE_EL1H_MASKED};
use kido_arm64_core::gic::GicV2;
use kido_arm64_core::SystemBus;
use kido_kirito::{compile_page, CompileOptions};
use std::io::Write;

const BASE: u64 = 0x4000_0000;
const SIZE: usize = 0x2_0000;
const CODE: u64 = BASE + 0x1000;
const DATA: u64 = BASE + 0x1_0000;
const STACK: u64 = BASE + 0x1_8000;

struct Bus {
    ram: Vec<u8>,
    gic: GicV2,
}
impl SystemBus for Bus {
    fn ram_base(&self) -> u64 {
        BASE
    }
    fn ram(&self) -> &[u8] {
        &self.ram
    }
    fn ram_mut(&mut self) -> &mut [u8] {
        &mut self.ram
    }
    fn mmio_read(&mut self, _: u64, _: usize) -> u64 {
        0
    }
    fn mmio_write(&mut self, _: u64, _: usize, _: u64) {}
    fn gic(&self) -> &GicV2 {
        &self.gic
    }
    fn gic_mut(&mut self) -> &mut GicV2 {
        &mut self.gic
    }
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn n(&mut self, n: u64) -> u32 {
        (self.next() % n) as u32
    }
    fn b(&mut self, bits: u32) -> u32 {
        (self.next() >> 17) as u32 & ((1u64 << bits) - 1) as u32
    }
    fn pick(&mut self, l: &[u32]) -> u32 {
        l[self.n(l.len() as u64) as usize]
    }
}

const MEM: [u32; 3] = [20, 21, 31];

struct Gen {
    r: Rng,
    regs: u32,
    vregs: u32,
}
impl Gen {
    fn g(&mut self) -> u32 {
        if self.r.n(24) == 0 {
            31
        } else {
            self.r.n(self.regs as u64)
        }
    }
    fn v(&mut self) -> u32 {
        self.r.n(self.vregs as u64)
    }
    fn int(&mut self) -> (&'static str, u32) {
        let (rd, rn, rm, sf) = (self.g(), self.g(), self.g(), self.r.b(1));
        let w = if sf != 0 { 64 } else { 32 };
        match self.r.n(22) {
            0 | 1 => (
                "addsub-imm",
                sf << 31
                    | self.r.b(2) << 29
                    | 0b100010 << 23
                    | (self.r.n(8) == 0) as u32 * (1 << 22)
                    | self.r.pick(&[0, 1, 2, 7, 255, 4095]) << 10
                    | self.r.n(self.regs as u64) << 5
                    | self.r.n(self.regs as u64),
            ),
            2 | 3 | 4 => (
                "addsub-reg",
                sf << 31
                    | self.r.b(2) << 29
                    | 0b01011 << 24
                    | self.r.n(3) << 22
                    | rm << 16
                    | if self.r.b(1) == 0 { 0 } else { self.r.n(w) } << 10
                    | rn << 5
                    | rd,
            ),
            5 => (
                "addsub-ext",
                sf << 31
                    | self.r.b(2) << 29
                    | 0b01011001 << 21
                    | rm << 16
                    | self.r.b(3) << 13
                    | self.r.n(5) << 10
                    | self.r.n(self.regs as u64) << 5
                    | self.r.n(self.regs as u64),
            ),
            6 | 7 => (
                "cmp-reg",
                sf << 31 | 0b11 << 29 | 0b01011 << 24 | rm << 16 | rn << 5 | 31,
            ),
            8 => (
                "logic-reg",
                sf << 31
                    | self.r.b(2) << 29
                    | 0b01010 << 24
                    | self.r.b(2) << 22
                    | self.r.b(1) << 21
                    | rm << 16
                    | if self.r.b(1) == 0 { 0 } else { self.r.n(w) } << 10
                    | rn << 5
                    | rd,
            ),
            9 => (
                "logic-imm",
                sf << 31
                    | self.r.b(2) << 29
                    | 0b100100 << 23
                    | (sf & self.r.b(1)) << 22
                    | self.r.n(w) << 16
                    | self.r.n(w) << 10
                    | rn << 5
                    | self.r.n(self.regs as u64),
            ),
            10 => (
                "movwide",
                sf << 31
                    | self.r.pick(&[0, 2, 3]) << 29
                    | 0b100101 << 23
                    | self.r.n(w / 16) << 21
                    | self.r.b(16) << 5
                    | rd,
            ),
            11 | 12 | 13 => (
                "csel",
                sf << 31
                    | self.r.b(1) << 30
                    | 0b011010100 << 21
                    | rm << 16
                    | self.r.b(4) << 12
                    | self.r.b(1) << 10
                    | rn << 5
                    | rd,
            ),
            14 => (
                "ccmp",
                sf << 31
                    | self.r.b(1) << 30
                    | 1 << 29
                    | 0b11010010 << 21
                    | rm << 16
                    | self.r.b(4) << 12
                    | self.r.b(1) << 11
                    | rn << 5
                    | self.r.b(4),
            ),
            15 => (
                "adc",
                sf << 31 | self.r.b(2) << 29 | 0b11010000 << 21 | rm << 16 | rn << 5 | rd,
            ),
            16 => (
                "dp2",
                sf << 31
                    | 0b0011010110 << 21
                    | rm << 16
                    | self.r.pick(&[2, 3, 8, 9, 10, 11]) << 10
                    | rn << 5
                    | rd,
            ),
            17 => (
                "dp1",
                sf << 31 | 0b1011010110 << 21 | self.r.n(6) << 10 | rn << 5 | rd,
            ),
            18 => (
                "dp3",
                if self.r.b(1) == 0 {
                    sf << 31
                        | 0b0011011000 << 21
                        | rm << 16
                        | self.r.b(1) << 15
                        | self.g() << 10
                        | rn << 5
                        | rd
                } else {
                    let op = self.r.pick(&[1, 2, 5, 6]);
                    1 << 31
                        | 0b0011011 << 24
                        | op << 21
                        | rm << 16
                        | if op & 3 == 2 {
                            31 << 10
                        } else {
                            self.r.b(1) << 15 | self.g() << 10
                        }
                        | rn << 5
                        | rd
                },
            ),
            19 => (
                "bitfield",
                sf << 31
                    | self.r.n(3) << 29
                    | 0b100110 << 23
                    | sf << 22
                    | self.r.n(w) << 16
                    | self.r.n(w) << 10
                    | rn << 5
                    | rd,
            ),
            20 => (
                "extr",
                sf << 31
                    | 0b00100111 << 23
                    | sf << 22
                    | rm << 16
                    | self.r.n(w) << 10
                    | rn << 5
                    | rd,
            ),
            _ => {
                if self.r.b(1) == 0 {
                    (
                        "adr",
                        self.r.b(2) << 29
                            | 0b10000 << 24
                            | self.r.b(1) << 31
                            | self.r.b(19) << 5
                            | rd,
                    )
                } else {
                    ("crc32", {
                        let sz = self.r.b(2);
                        (sz == 3) as u32 * (1 << 31)
                            | 0b0011010110 << 21
                            | rm << 16
                            | 0b010 << 13
                            | self.r.b(1) << 12
                            | sz << 10
                            | rn << 5
                            | rd
                    })
                }
            }
        }
    }
    fn mem(&mut self) -> (&'static str, u32) {
        let base = self.r.pick(&MEM);
        let t = self.g();
        match self.r.n(15) {
            0 | 1 => (
                "rebase",
                0b1001000100 << 22 | self.r.n(64) * 8 << 10 | 20 << 5 | 21,
            ),
            2 | 3 => {
                let sz = self.r.b(2);
                (
                    "ldst-uimm",
                    sz << 30
                        | 0b111001 << 24
                        | self.opc(sz) << 22
                        | self.r.n(40) << 10
                        | base << 5
                        | t,
                )
            }
            4 | 5 => {
                let sz = self.r.b(2);
                (
                    "ldst-unscaled",
                    sz << 30
                        | 0b111000 << 24
                        | self.opc(sz) << 22
                        | self.r.b(9) << 12
                        | base << 5
                        | t,
                )
            }
            6 | 7 => {
                let sz = self.r.b(2);
                (
                    "ldst-prepost",
                    sz << 30
                        | 0b111000 << 24
                        | self.opc(sz) << 22
                        | self.r.b(9) << 12
                        | self.r.pick(&[1, 3]) << 10
                        | 21 << 5
                        | t,
                )
            }
            8 => {
                let sz = self.r.b(2);
                (
                    "ldst-regoff",
                    sz << 30
                        | 0b111000 << 24
                        | self.opc(sz) << 22
                        | 1 << 21
                        | 22 << 16
                        | self.r.pick(&[2, 3, 6, 7]) << 13
                        | self.r.b(1) << 12
                        | 0b10 << 10
                        | base << 5
                        | t,
                )
            }
            9 | 10 => {
                let opc = self.r.pick(&[0, 1, 2]);
                let l = if opc == 1 { 1 } else { self.r.b(1) };
                (
                    "ldst-pair",
                    opc << 30
                        | 0b101 << 27
                        | self.r.pick(&[1, 2, 3]) << 23
                        | l << 22
                        | self.r.b(7) << 15
                        | self.g() << 10
                        | 21 << 5
                        | t,
                )
            }
            11 => {
                let sz = self.r.b(2);
                (
                    "ldar-stlr",
                    sz << 30
                        | 0b001000 << 24
                        | 1 << 23
                        | self.r.b(1) << 22
                        | 31 << 16
                        | self.r.b(1) << 15
                        | 31 << 10
                        | 20 << 5
                        | t,
                )
            }
            12 => {
                let sz = self.r.pick(&[2, 3]);
                (
                    "lse",
                    sz << 30
                        | 0b111000 << 24
                        | self.r.b(2) << 22
                        | 1 << 21
                        | self.g() << 16
                        | self.r.pick(&[0, 1, 2, 3, 4, 5, 6, 7, 8]) << 12
                        | 20 << 5
                        | t,
                )
            }
            13 => {
                let sz = self.r.pick(&[2, 3]);
                (
                    "cas",
                    sz << 30
                        | 0b0010001 << 23
                        | self.r.b(1) << 22
                        | 1 << 21
                        | self.g() << 16
                        | self.r.b(1) << 15
                        | 31 << 10
                        | 20 << 5
                        | t,
                )
            }
            _ => (
                "index",
                0b1001001001 << 22
                    | 61 << 16
                    | self.r.n(6) << 10
                    | self.r.n(self.regs as u64) << 5
                    | 22,
            ),
        }
    }
    fn opc(&mut self, sz: u32) -> u32 {
        match sz {
            3 => self.r.b(1),
            2 => self.r.n(3),
            _ => self.r.b(2),
        }
    }
    fn simd_mem(&mut self) -> (&'static str, u32) {
        let base = self.r.pick(&MEM);
        let t = self.v();
        let (sz, opc) = [(0, 0), (1, 0), (2, 0), (3, 0), (0, 2), (0, 2)][self.r.n(6) as usize];
        let l = self.r.b(1);
        match self.r.n(6) {
            0 | 1 => (
                "v-uimm",
                sz << 30 | 0b111101 << 24 | (opc | l) << 22 | self.r.n(16) << 10 | base << 5 | t,
            ),
            2 => (
                "v-unscaled",
                sz << 30
                    | 0b111100 << 24
                    | (opc | l) << 22
                    | self.r.b(9) << 12
                    | self.r.pick(&[0, 1, 3]) << 10
                    | 21 << 5
                    | t,
            ),
            3 | 4 => (
                "v-pair",
                self.r.n(3) << 30
                    | 0b1011 << 26
                    | self.r.pick(&[1, 2, 3]) << 23
                    | l << 22
                    | self.r.b(7) << 15
                    | self.v() << 10
                    | 21 << 5
                    | t,
            ),
            _ => (
                "v-struct",
                self.r.b(1) << 30
                    | 0b0011001 << 23
                    | l << 22
                    | 31 << 16
                    | self.r.pick(&[7, 10, 8, 4, 0]) << 12
                    | self.r.b(2) << 10
                    | 21 << 5
                    | t,
            ),
        }
    }
    fn simd(&mut self) -> (&'static str, u32) {
        let (d, n, m, q, u) = (self.v(), self.v(), self.v(), self.r.b(1), self.r.b(1));
        let s = self.r.b(2);
        let gpr = self.g();
        match self.r.n(16) {
            0 | 1 | 2 => (
                "v-3same",
                q << 30
                    | u << 29
                    | 0b01110 << 24
                    | s << 22
                    | 1 << 21
                    | m << 16
                    | self.r.n(24) << 11
                    | 1 << 10
                    | n << 5
                    | d,
            ),
            3 => (
                "v-3same-fp",
                q << 30
                    | u << 29
                    | 0b01110 << 24
                    | s << 22
                    | 1 << 21
                    | m << 16
                    | (24 + self.r.n(8)) << 11
                    | 1 << 10
                    | n << 5
                    | d,
            ),
            4 => (
                "v-3diff",
                q << 30
                    | u << 29
                    | 0b01110 << 24
                    | s << 22
                    | 1 << 21
                    | m << 16
                    | self.r.b(4) << 12
                    | n << 5
                    | d,
            ),
            5 | 6 => (
                "v-2misc",
                q << 30
                    | u << 29
                    | 0b01110 << 24
                    | s << 22
                    | 0b10000 << 17
                    | self.r.b(5) << 12
                    | 0b10 << 10
                    | n << 5
                    | d,
            ),
            7 => (
                "v-across",
                q << 30
                    | u << 29
                    | 0b01110 << 24
                    | s << 22
                    | 0b11000 << 17
                    | self.r.pick(&[3, 10, 26, 27, 12, 15]) << 12
                    | 0b10 << 10
                    | n << 5
                    | d,
            ),
            8 | 9 => (
                "v-shift",
                q << 30
                    | u << 29
                    | 0b011110 << 23
                    | (8 + self.r.n(120)) << 16
                    | self.r.b(5) << 11
                    | 1 << 10
                    | n << 5
                    | d,
            ),
            10 => (
                "v-perm",
                q << 30
                    | 0b001110 << 24
                    | s << 22
                    | m << 16
                    | self.r.b(3) << 12
                    | 0b10 << 10
                    | n << 5
                    | d,
            ),
            11 => {
                if self.r.b(1) == 0 {
                    (
                        "v-ext",
                        q << 30
                            | 0b101110 << 24
                            | m << 16
                            | self.r.n(if q != 0 { 16 } else { 8 }) << 11
                            | n << 5
                            | d,
                    )
                } else {
                    (
                        "v-tbl",
                        q << 30
                            | 0b001110 << 24
                            | m << 16
                            | self.r.b(2) << 13
                            | self.r.b(1) << 12
                            | n << 5
                            | d,
                    )
                }
            }
            12 => {
                let op = self.r.pick(&[0, 1, 3, 5, 7]);
                let imm5 = 1 + self.r.n(31);
                if op == 1 || op == 3 {
                    (
                        "v-from-gpr",
                        if op == 3 { 1 } else { q } << 30
                            | 0b01110 << 25 >> 1
                            | imm5 << 16
                            | op << 11
                            | 1 << 10
                            | gpr << 5
                            | d,
                    )
                } else if op >= 5 {
                    (
                        "v-to-gpr",
                        q << 30 | 0b001110 << 24 | imm5 << 16 | op << 11 | 1 << 10 | n << 5 | gpr,
                    )
                } else {
                    (
                        "v-dup",
                        q << 30 | 0b001110 << 24 | imm5 << 16 | op << 11 | 1 << 10 | n << 5 | d,
                    )
                }
            }
            13 => (
                "v-modimm",
                q << 30
                    | u << 29
                    | 0b01111 << 24
                    | self.r.b(3) << 16
                    | self.r.b(4) << 12
                    | 1 << 10
                    | self.r.b(5) << 5
                    | d,
            ),
            14 => (
                "v-elem",
                q << 30
                    | u << 29
                    | 0b01111 << 24
                    | s << 22
                    | self.r.b(2) << 20
                    | (m & 15) << 16
                    | self.r.b(4) << 12
                    | self.r.b(1) << 11
                    | n << 5
                    | d,
            ),
            _ => (
                "v-scalar",
                1 << 30
                    | u << 29
                    | 0b11110 << 24
                    | s << 22
                    | 1 << 21
                    | m << 16
                    | self.r.b(5) << 11
                    | 1 << 10
                    | n << 5
                    | d,
            ),
        }
    }
    fn fp(&mut self) -> (&'static str, u32) {
        let (d, n, m, t, sf) = (self.v(), self.v(), self.v(), self.r.b(1), self.r.b(1));
        let gpr = self.g();
        match self.r.n(12) {
            0 | 1 | 2 => (
                "fp-2src",
                0b11110 << 24
                    | t << 22
                    | 1 << 21
                    | m << 16
                    | self.r.n(9) << 12
                    | 0b10 << 10
                    | n << 5
                    | d,
            ),
            3 | 4 => (
                "fp-1src",
                0b11110 << 24 | t << 22 | 1 << 21 | self.r.n(16) << 15 | 1 << 14 | n << 5 | d,
            ),
            5 => (
                "fp-fma",
                0b11111 << 24
                    | t << 22
                    | self.r.b(1) << 21
                    | m << 16
                    | self.r.b(1) << 15
                    | self.v() << 10
                    | n << 5
                    | d,
            ),
            6 => (
                "fp-cmp",
                0b11110 << 24
                    | t << 22
                    | 1 << 21
                    | m << 16
                    | 0b1000 << 10
                    | n << 5
                    | self.r.b(2) << 3,
            ),
            7 => (
                "fp-ccmp",
                0b11110 << 24
                    | t << 22
                    | 1 << 21
                    | m << 16
                    | self.r.b(4) << 12
                    | 1 << 10
                    | n << 5
                    | self.r.b(1) << 4
                    | self.r.b(4),
            ),
            8 => (
                "fp-csel",
                0b11110 << 24
                    | t << 22
                    | 1 << 21
                    | m << 16
                    | self.r.b(4) << 12
                    | 0b11 << 10
                    | n << 5
                    | d,
            ),
            9 => (
                "fp-toint",
                sf << 31
                    | 0b11110 << 24
                    | t << 22
                    | 1 << 21
                    | self.r.b(2) << 19
                    | self.r.pick(&[0, 1, 4, 5]) << 16
                    | n << 5
                    | gpr,
            ),
            10 => (
                "fp-fromint",
                sf << 31
                    | 0b11110 << 24
                    | t << 22
                    | 1 << 21
                    | self.r.pick(&[2, 3]) << 16
                    | gpr << 5
                    | d,
            ),
            _ => {
                if self.r.b(1) == 0 {
                    (
                        "fp-imm",
                        0b11110 << 24 | t << 22 | 1 << 21 | self.r.b(8) << 13 | 1 << 12 | d,
                    )
                } else if self.r.b(1) == 0 {
                    (
                        "fp-mov-to",
                        sf << 31 | 0b11110 << 24 | sf << 22 | 1 << 21 | 6 << 16 | n << 5 | gpr,
                    )
                } else {
                    (
                        "fp-mov-from",
                        sf << 31 | 0b11110 << 24 | sf << 22 | 1 << 21 | 7 << 16 | gpr << 5 | d,
                    )
                }
            }
        }
    }
}

fn options() -> CompileOptions {
    CompileOptions {
        base_va: CODE,
        page_size: 4096,
        entry_offsets: vec![0],
        max_insns_per_block: 128,
        side_exit_slow_mem: true,
        enable_base_cache: true,
        enable_structured_loops: true,
        enable_simd: true,
        enable_branch_hints: true,
        ..Default::default()
    }
}

fn page(insns: &[u32]) -> Vec<u8> {
    let mut code = vec![0u8; 4096];
    for (i, w) in insns.iter().chain([0xD400_0002u32].iter()).enumerate() {
        code[i * 4..i * 4 + 4].copy_from_slice(&w.to_le_bytes());
    }
    code
}

fn native(insn: u32) -> bool {
    compile_page(&page(&[insn]), &options())
        .map(|c| c.stats.num_native_insns >= 1)
        .unwrap_or(false)
}

fn value(r: &mut Rng) -> u64 {
    match r.n(8) {
        0 => 0,
        1 => r.n(40) as u64,
        2 => (r.n(40) as u64).wrapping_neg(),
        3 => [
            0x7FFF_FFFF,
            0x8000_0000,
            0xFFFF_FFFF,
            1 << 63,
            (1 << 63) - 1,
        ][r.n(5) as usize],
        4 => r.next() & 0xFFFF_FFFF,
        _ => r.next(),
    }
}

fn lanes(r: &mut Rng, fp: bool) -> u128 {
    if !fp && r.n(3) != 0 {
        return (r.next() as u128) << 64 | r.next() as u128;
    }
    let f = |r: &mut Rng| match r.n(12) {
        0 => 0.0,
        1 => -0.0,
        2 => 1.5,
        3 => f64::INFINITY,
        4 => 1e300,
        5 => 1e-310,
        6 => -3e9,
        7 => 2147483647.5,
        _ => (r.next() as i32 as f64) / 65536.0,
    };
    if r.b(1) == 0 {
        (f(r).to_bits() as u128) << 64 | f(r).to_bits() as u128
    } else {
        let mut v = 0u128;
        for i in 0..4 {
            v |= ((f(r) as f32).to_bits() as u128) << (i * 32);
        }
        v
    }
}

fn nan(c: &Cpu) -> bool {
    (0..8).any(|r| {
        let v = c.v[r];
        (0..4).any(|i| f32::from_bits((v >> (i * 32)) as u32).is_nan())
            || (0..2).any(|i| f64::from_bits((v >> (i * 64)) as u64).is_nan())
    })
}

fn zero(v: u128) -> bool {
    [v as u64, (v >> 64) as u64]
        .iter()
        .any(|lane| f64::from_bits(*lane) == 0.0)
}

fn push_state(o: &mut Vec<u8>, c: &Cpu) {
    for r in 0..31 {
        o.extend(c.x[r].to_le_bytes());
    }
    o.extend(c.read_sp().to_le_bytes());
    o.extend(c.pc.to_le_bytes());
    o.extend(c.pstate.to_le_bytes());
    for v in c.v.iter() {
        o.extend(v.to_le_bytes());
    }
    o.extend(c.insn_count.to_le_bytes());
}

fn build(seed: u64, idx: u64, mode: &str, drop: &[usize]) -> Option<Vec<u8>> {
    let mut g = Gen {
        r: Rng(seed
            .wrapping_mul(0x1_0000_0001)
            .wrapping_add(idx)
            .wrapping_mul(0xD134_2543_DE82_EF95)),
        regs: 0,
        vregs: 0,
    };
    g.regs = 3 + g.r.n(8);
    g.vregs = 2 + g.r.n(6);
    let len = 6 + g.r.n(50) as usize;
    let mut insns: Vec<u32> = Vec::new();
    let mut kinds: Vec<&'static str> = Vec::new();
    let mut open: Option<(usize, u32)> = None;
    while insns.len() < len {
        if mode != "straight" && open.is_none() && g.r.n(12) == 0 {
            insns.push(0x5280_0000 | (1 + g.r.n(6)) << 5 | 24);
            insns.push(0x5280_0000 | 1 << 5 | 25);
            kinds.extend(["loop-set", "loop-set"]);
            open = Some((insns.len(), g.r.b(1)));
        }
        if let Some((at, how)) = open {
            if insns.len() > at + 3 && g.r.n(10) == 0 {
                insns.push(if how == 0 {
                    0x7100_0400 | 24 << 5 | 24
                } else {
                    0x6B00_0000 | 25 << 16 | 24 << 5 | 24
                });
                let back = at as i64 - insns.len() as i64;
                insns.push(0x5400_0001 | ((back as u32) & 0x7FFFF) << 5);
                kinds.extend(["loop-sub", "loop-back"]);
                open = None;
                continue;
            }
        }
        if mode != "straight" && g.r.n(9) == 0 {
            let skip = 2 + g.r.n(5);
            let t = g.r.n(g.regs as u64);
            let (k, w) = match g.r.n(6) {
                0 | 1 | 2 => ("b.cond", 0x5400_0000 | skip << 5 | g.r.b(4)),
                3 => (
                    "cbz",
                    g.r.b(1) << 31 | 0b011010 << 25 | g.r.b(1) << 24 | skip << 5 | t,
                ),
                4 => (
                    "tbz",
                    g.r.b(1) << 31
                        | 0b011011 << 25
                        | g.r.b(1) << 24
                        | g.r.b(5) << 19
                        | skip << 5
                        | t,
                ),
                _ => ("b", 0x1400_0000 | skip),
            };
            insns.push(w);
            kinds.push(k);
            continue;
        }
        let (k, w) = match mode {
            "int" => g.int(),
            "mem" => {
                if g.r.b(1) == 0 {
                    g.mem()
                } else {
                    g.int()
                }
            }
            "simd" => match g.r.n(4) {
                0 => g.int(),
                1 => g.simd_mem(),
                _ => g.simd(),
            },
            "fp" => match g.r.n(5) {
                0 => g.int(),
                1 => g.simd_mem(),
                _ => g.fp(),
            },
            _ => match g.r.n(8) {
                0 | 1 | 2 => g.int(),
                3 | 4 => g.mem(),
                5 => g.simd_mem(),
                6 => g.simd(),
                _ => g.fp(),
            },
        };
        if k == "v-to-gpr"
            && (w >> 16) & 7 == 0
            && !((w >> 30) & 1 == 1 && (w >> 19) & 1 == 1 && (w >> 11) & 15 == 7)
        {
            continue;
        }
        if k == "v-to-gpr" && (w >> 16) & 3 == 0 && (w >> 30) & 1 == 0 && (w >> 11) & 15 == 5 {
            continue;
        }
        if k == "v-shift" && (w >> 16) & 0x7F == 0x40 {
            continue;
        }
        if k == "fp-2src" && (w >> 13) & 7 == 3 {
            continue;
        }
        if !native(w) {
            continue;
        }
        insns.push(w);
        kinds.push(k);
    }
    if let Some((at, _)) = open {
        insns.push(0x7100_0400 | 24 << 5 | 24);
        let back = at as i64 - insns.len() as i64;
        insns.push(0x5400_0001 | ((back as u32) & 0x7FFFF) << 5);
        kinds.extend(["loop-sub", "loop-back"]);
    }
    for _ in 0..7 {
        insns.push(0xD503_201F);
        kinds.push("nop");
    }
    for &i in drop {
        if i < insns.len() {
            insns[i] = 0xD503_201F;
            kinds[i] = "nop";
        }
    }

    let mut cpu = Cpu::new();
    cpu.pc = CODE;
    cpu.pstate = PSTATE_EL1H_MASKED | (g.r.b(4) as u64) << 28;
    cpu.sys.cpacr_el1 = 3 << 20;
    cpu.write_sp(STACK);
    for r in 0..31 {
        cpu.x[r] = value(&mut g.r);
    }
    cpu.x[20] = DATA;
    cpu.x[21] = DATA + 0x800;
    cpu.x[22] = 64;
    for r in 0..32 {
        cpu.v[r] = lanes(&mut g.r, mode == "fp");
    }
    let mut bus = Bus {
        ram: vec![0u8; SIZE],
        gic: GicV2::new(),
    };
    let code = page(&insns);
    bus.ram[0x1000..0x2000].copy_from_slice(&code);
    for i in (0x8000..SIZE).step_by(8) {
        bus.ram[i..i + 8].copy_from_slice(&g.r.next().to_le_bytes());
    }
    let halt = CODE + insns.len() as u64 * 4;
    let mut out = Vec::new();
    push_state(&mut out, &cpu);
    let before = bus.ram[0x8000..].to_vec();
    let mut steps = 0;
    while cpu.pc != halt {
        let k = kinds
            .get(((cpu.pc - CODE) / 4) as usize)
            .copied()
            .unwrap_or("");
        let fp = (k.starts_with("fp-") && k != "fp-mov-to" && k != "fp-mov-from")
            || [
                "v-3same-fp",
                "v-2misc",
                "v-elem",
                "v-scalar",
                "v-across",
                "v-shift",
            ]
            .contains(&k);
        if fp && nan(&cpu) {
            return None;
        }
        let pc = cpu.pc;
        cpu.step_batch(&mut bus, 1);
        if fp && nan(&cpu) {
            return None;
        }
        if ["fp-fma", "v-3same-fp", "v-elem", "v-scalar"].contains(&k)
            && zero(cpu.v[(insns[((pc - CODE) / 4) as usize] & 31) as usize])
        {
            return None;
        }
        steps += 1;
        if steps > 4000 || cpu.pc < CODE || cpu.pc > halt {
            return None;
        }
    }
    if bus.ram[0x1000..0x2000] != code[..]
        || bus.ram[..0x1000].iter().any(|&b| b != 0)
        || bus.ram[0x2000..0x8000].iter().any(|&b| b != 0)
    {
        return None;
    }
    push_state(&mut out, &cpu);
    out.extend(before);
    out.extend(&bus.ram[0x8000..]);
    let main = compile_page(&code, &options()).ok()?;
    out.extend((main.wasm_bytes.len() as u32).to_le_bytes());
    out.extend(&main.wasm_bytes);
    out.extend((main.block_entries.len() as u32).to_le_bytes());
    for &(entry, _) in &main.block_entries {
        out.extend(entry.to_le_bytes());
    }
    out.extend((insns.len() as u32).to_le_bytes());
    for w in &insns {
        out.extend(w.to_le_bytes());
    }
    Some(out)
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (mode, seed, from, count) = (
        a[1].as_str(),
        a[2].parse::<u64>().unwrap(),
        a[3].parse::<u64>().unwrap(),
        a[4].parse::<u64>().unwrap(),
    );
    let drop: Vec<usize> = a
        .get(5)
        .map(|s| s.split(',').filter_map(|x| x.parse().ok()).collect())
        .unwrap_or_default();
    let stdout = std::io::stdout();
    let mut w = std::io::BufWriter::with_capacity(1 << 20, stdout.lock());
    for idx in from..from + count {
        let Some(body) = build(seed, idx, mode, &drop) else {
            continue;
        };
        w.write_all(&(idx as u32).to_le_bytes()).unwrap();
        w.write_all(&(body.len() as u32).to_le_bytes()).unwrap();
        if w.write_all(&body).is_err() {
            return;
        }
    }
    w.flush().unwrap();
}
