#include <ft2build.h>
#include FT_FREETYPE_H
#include FT_OUTLINE_H
#include FT_BBOX_H
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define CHECK(c, m) do { if (!(c)) { printf("FAIL %s\n", m); return 1; } } while (0)

typedef struct {
  unsigned char *at;
  size_t size;
} Bytes;

static void put(Bytes *b, unsigned long value, int width) {
  while (width--) b->at[b->size++] = (value >> (8 * width)) & 255;
}

static Bytes bytes(size_t room) {
  Bytes b = {calloc(1, room), 0};
  if (!b.at) abort();
  return b;
}

typedef struct {
  const char *tag;
  Bytes data;
} Table;

static Bytes sfnt(const Table *tables, int count) {
  size_t size = 12 + 16 * count;
  for (int i = 0; i < count; i++) size += (tables[i].data.size + 3) & ~(size_t)3;
  Bytes font = bytes(size);
  put(&font, 0x00010000, 4);
  put(&font, count, 2);
  font.size += 6;
  size_t offset = 12 + 16 * count;
  for (int i = 0; i < count; i++) {
    memcpy(font.at + font.size, tables[i].tag, 4);
    font.size += 4;
    put(&font, 0, 4);
    put(&font, offset, 4);
    put(&font, tables[i].data.size, 4);
    memcpy(font.at + offset, tables[i].data.at, tables[i].data.size);
    offset += (tables[i].data.size + 3) & ~(size_t)3;
    free(tables[i].data.at);
  }
  font.size = size;
  return font;
}

static Bytes head(void) {
  Bytes b = bytes(54);
  put(&b, 0x00010000, 4);
  put(&b, 0x00010000, 4);
  put(&b, 0, 4);
  put(&b, 0x5F0F3CF5, 4);
  put(&b, 0, 2);
  put(&b, 64, 2);
  b.size += 16;
  put(&b, 0, 4);
  put(&b, 64, 2);
  put(&b, 64, 2);
  put(&b, 0, 2);
  put(&b, 8, 2);
  put(&b, 2, 2);
  put(&b, 1, 2);
  put(&b, 0, 2);
  return b;
}

static Bytes hhea(int width) {
  Bytes b = bytes(34 + width);
  put(&b, 0x00010000, 4);
  put(&b, 64, 2);
  put(&b, 0, 4);
  put(&b, 64, 2);
  b.size += 22;
  put(&b, 1, width);
  return b;
}

static Bytes hmtx(int glyphs, int left) {
  Bytes b = bytes(2 + 2 * glyphs);
  put(&b, 64, 2);
  while (glyphs--) put(&b, left, 2);
  return b;
}

static Bytes maxp(int glyphs, int width) {
  Bytes b = bytes(4 + width);
  put(&b, 0x00005000, 4);
  put(&b, glyphs, width);
  return b;
}

static Bytes square(int from, int to) {
  Bytes b = bytes(36);
  put(&b, 1, 2);
  put(&b, from, 2);
  put(&b, from, 2);
  put(&b, to, 2);
  put(&b, to, 2);
  put(&b, 3, 2);
  put(&b, 0, 2);
  put(&b, 0x01010101, 4);
  put(&b, from, 2);
  put(&b, 0, 2);
  put(&b, to - from, 2);
  put(&b, 0, 2);
  put(&b, from, 2);
  put(&b, to - from, 2);
  put(&b, 0, 2);
  put(&b, from - to, 2);
  b.size = 36;
  return b;
}

static Bytes loca(int glyphs, int drawn, int size) {
  Bytes b = bytes(4 * (glyphs + 1));
  for (int i = 0; i <= glyphs; i++) put(&b, i > drawn ? size : 0, 4);
  return b;
}

static Bytes cmap(unsigned long character, unsigned long glyph) {
  Bytes b = bytes(40);
  put(&b, 0, 2);
  put(&b, 1, 2);
  put(&b, 3, 2);
  put(&b, 10, 2);
  put(&b, 12, 4);
  put(&b, 12, 2);
  put(&b, 0, 2);
  put(&b, 28, 4);
  put(&b, 0, 4);
  put(&b, 1, 4);
  put(&b, character, 4);
  put(&b, character, 4);
  put(&b, glyph, 4);
  return b;
}

static Bytes varc(void) {
  static const unsigned char parts[] = {0x00, 0, 1, 0x81, 0x30, 0, 1, 0, 10, 0, 15, 0x08, 0x00};
  Bytes b = bytes(64);
  put(&b, 0x00010000, 4);
  put(&b, 24, 4);
  b.size += 12;
  put(&b, 30, 4);
  put(&b, 1, 2);
  put(&b, 1, 2);
  put(&b, 2, 2);
  put(&b, 1, 4);
  put(&b, 1, 1);
  put(&b, 1, 1);
  put(&b, 1 + sizeof parts, 1);
  memcpy(b.at + b.size, parts, sizeof parts);
  b.size += sizeof parts;
  return b;
}

static const unsigned char LETTER[8] = {0xF0, 0x80, 0x80, 0xE1, 0x80, 0x80, 0x80, 0x03};

static Bytes eblc(void) {
  Bytes b = bytes(80);
  put(&b, 0x00020000, 4);
  put(&b, 1, 4);
  put(&b, 56, 4);
  put(&b, 24, 4);
  put(&b, 1, 4);
  put(&b, 0, 4);
  for (int i = 0; i < 2; i++) {
    put(&b, 8, 1);
    put(&b, 0, 1);
    put(&b, 8, 1);
    b.size += 9;
  }
  put(&b, 1, 2);
  put(&b, 1, 2);
  put(&b, 8, 1);
  put(&b, 8, 1);
  put(&b, 1, 1);
  put(&b, 1, 1);
  put(&b, 1, 2);
  put(&b, 1, 2);
  put(&b, 8, 4);
  put(&b, 1, 2);
  put(&b, 1, 2);
  put(&b, 4, 4);
  put(&b, 0, 4);
  put(&b, 5 + sizeof LETTER, 4);
  return b;
}

static Bytes ebdt(void) {
  Bytes b = bytes(32);
  put(&b, 0x00020000, 4);
  put(&b, 8, 1);
  put(&b, 8, 1);
  put(&b, 0, 1);
  put(&b, 8, 1);
  put(&b, 9, 1);
  memcpy(b.at + b.size, LETTER, sizeof LETTER);
  b.size += sizeof LETTER;
  return b;
}

static int ink(FT_Face face, FT_UInt glyph, int *left, int *bottom) {
  if (FT_Set_Pixel_Sizes(face, 64, 64)) return -1;
  if (FT_Load_Glyph(face, glyph, FT_LOAD_NO_HINTING) || FT_Render_Glyph(face->glyph, FT_RENDER_MODE_NORMAL)) return -1;
  FT_Bitmap *bitmap = &face->glyph->bitmap;
  int full = 0;
  for (unsigned y = 0; y < bitmap->rows; y++)
    for (unsigned x = 0; x < bitmap->width; x++) {
      int value = bitmap->buffer[y * bitmap->pitch + x];
      if (value == 255) full++;
      else if (value) return -2;
    }
  *left = face->glyph->bitmap_left;
  *bottom = face->glyph->bitmap_top - (int)bitmap->rows;
  return full;
}

static int row(int ok, const char *name) {
  printf("%s %s\n", ok ? "ok" : "FAIL", name);
  return !ok;
}

static int extended_font(FT_Library lib) {
  enum { GLYPHS = 65540, DRAWN = 65538 };
  FT_Face face;
  int count = -1, left = -1, bottom = -1;
  FT_UInt glyph = 0;
  FT_Long glyphs = 0;
  Table tables[] = {{"GLYF", square(8, 40)}, {"HHEA", hhea(4)}, {"HMTX", hmtx(GLYPHS, 8)}, {"LOCA", loca(GLYPHS, DRAWN, 36)},
                    {"MAXP", maxp(GLYPHS, 3)}, {"cmap", cmap(0x20000, DRAWN)}, {"head", head()}};
  Bytes font = sfnt(tables, 7);
  FT_Error error = FT_New_Memory_Face(lib, font.at, font.size, 0, &face);
  if (!error) {
    glyphs = face->num_glyphs;
    glyph = FT_Get_Char_Index(face, 0x20000);
    count = ink(face, glyph, &left, &bottom);
    FT_Done_Face(face);
  }
  free(font.at);
  printf("font with 65540 glyphs: error 0x%02x, %ld glyphs, U+20000 is glyph %u with %d pixels at %d,%d\n", error, glyphs, glyph, count, left, bottom);
  return row(!error && glyphs == GLYPHS && glyph == DRAWN && count == 32 * 32 && left == 8 && bottom == 8, "a font with 65540 glyphs draws glyph 65538");
}

static int composite_font(FT_Library lib) {
  FT_Face face;
  int count = -1, left = -1, bottom = -1;
  Table tables[] = {{"VARC", varc()}, {"cmap", cmap('A', 2)}, {"glyf", square(10, 20)}, {"head", head()},
                    {"hhea", hhea(2)}, {"hmtx", hmtx(3, 10)}, {"loca", loca(3, 1, 36)}, {"maxp", maxp(3, 2)}};
  Bytes font = sfnt(tables, 8);
  FT_Error error = FT_New_Memory_Face(lib, font.at, font.size, 0, &face);
  if (!error) {
    count = ink(face, FT_Get_Char_Index(face, 'A'), &left, &bottom);
    FT_Done_Face(face);
  }
  free(font.at);
  printf("VARC composite: error 0x%02x, %d pixels at %d,%d\n", error, count, left, bottom);
  return row(!error && count == 10 * 10 + 20 * 20 && left == 10 && bottom == 10, "a VARC glyph draws a square and a copy at twice the size");
}

static int bitmap_font(FT_Library lib) {
  FT_Face face;
  FT_Error load = -1;
  int same = 0;
  Table tables[] = {{"EBDT", ebdt()}, {"EBLC", eblc()}, {"cmap", cmap('F', 1)}, {"head", head()},
                    {"hhea", hhea(2)}, {"hmtx", hmtx(2, 0)}, {"maxp", maxp(2, 2)}};
  Bytes font = sfnt(tables, 7);
  FT_Error error = FT_New_Memory_Face(lib, font.at, font.size, 0, &face);
  if (!error) {
    FT_UInt glyph = FT_Get_Char_Index(face, 'F');
    error = FT_IS_SCALABLE(face) || face->num_fixed_sizes != 1 ? -1 : FT_Select_Size(face, 0);
    for (int i = 0; !error && i < 2; i++) {
      load = FT_Load_Glyph(face, glyph, i ? FT_LOAD_NO_BITMAP : FT_LOAD_DEFAULT);
      FT_Bitmap *bitmap = &face->glyph->bitmap;
      same = !load && bitmap->pixel_mode == FT_PIXEL_MODE_MONO && bitmap->rows == 8 && bitmap->width == 8;
      for (int y = 0; same && y < 8; y++) same = bitmap->buffer[y * bitmap->pitch] == LETTER[y];
      if (!same && !i) error = -1;
    }
    FT_Done_Face(face);
  }
  free(font.at);
  printf("bitmap-only font: error 0x%02x, FT_LOAD_NO_BITMAP: error 0x%02x\n", error, load);
  return row(!error && same, "a bitmap-only font gives its bitmap with FT_LOAD_NO_BITMAP too");
}

int main(int argc, char **argv) {
  FT_Library lib;
  CHECK(!FT_Init_FreeType(&lib), "FT_Init_FreeType");
  FT_Int maj, min, pat;
  FT_Library_Version(lib, &maj, &min, &pat);
  FT_Face face;
  static const unsigned char junk[64] = "not a font at all";
  FT_Error fe = FT_New_Memory_Face(lib, junk, sizeof junk, 0, &face);
  printf("garbage face: error 0x%02x\n", fe);
  CHECK(fe != 0, "a buffer that is no font is refused");
  FT_Outline o;
  CHECK(!FT_Outline_New(lib, 8, 2, &o), "FT_Outline_New");
  FT_Vector pts[8] = {{2 * 64, 2 * 64}, {30 * 64, 2 * 64}, {30 * 64, 30 * 64}, {2 * 64, 30 * 64},
                      {10 * 64, 10 * 64}, {10 * 64, 22 * 64}, {22 * 64, 22 * 64}, {22 * 64, 10 * 64}};
  memcpy(o.points, pts, sizeof pts);
  memset(o.tags, FT_CURVE_TAG_ON, 8);
  o.contours[0] = 3;
  o.contours[1] = 7;
  o.n_points = 8;
  o.n_contours = 2;
  CHECK(!FT_Outline_Check(&o), "FT_Outline_Check");
  FT_BBox box;
  CHECK(!FT_Outline_Get_BBox(&o, &box) && box.xMin == 128 && box.yMax == 1920, "FT_Outline_Get_BBox");
  static unsigned char px[32 * 32];
  FT_Bitmap bm = {0};
  bm.rows = 32;
  bm.width = 32;
  bm.pitch = 32;
  bm.buffer = px;
  bm.num_grays = 256;
  bm.pixel_mode = FT_PIXEL_MODE_GRAY;
  CHECK(!FT_Outline_Get_Bitmap(lib, &o, &bm), "FT_Outline_Get_Bitmap");
  int full = 0, empty = 0;
  for (int i = 0; i < 32 * 32; i++) {
    if (px[i] == 255) full++;
    if (px[i] == 0) empty++;
  }
  printf("square ring: %d full, %d empty pixels\n", full, empty);
  CHECK(full == 28 * 28 - 12 * 12 && empty == 32 * 32 - (28 * 28 - 12 * 12), "the 28x28 square with a 12x12 hole fills exactly 640 pixels");
  CHECK(px[31 * 32 - 16 * 32 + 16] == 0 && px[(31 - 5) * 32 + 5] == 255, "the hole is empty and the ring is inked");
  char path[512];
  snprintf(path, sizeof path, "%s/probe.pgm", argc > 1 ? argv[1] : ".");
  FILE *f = fopen(path, "wb");
  CHECK(f && fprintf(f, "P5\n32 32\n255\n") > 0 && fwrite(px, 1, sizeof px, f) == sizeof px && !fclose(f), "write probe.pgm");
  FT_Outline_Done(lib, &o);
  int failed = bitmap_font(lib) + composite_font(lib) + extended_font(lib);
  FT_Done_FreeType(lib);
  if (failed) return 1;
  printf("freetype %d.%d.%d\n", maj, min, pat);
  printf("probe ok\n");
  return 0;
}
