const block = (index, text, role = "paragraph") => ({ index, text, role, bbox: [0, 0, 1, 1], font_size: 11 });

export function makeDocument(overrides = {}) {
  const content = {
    title: "Guide",
    author: "Ada",
    page_count: 3,
    word_count: 24,
    outline: [],
    warnings: [],
    pages: [
      {
        number: 1, width: 595, height: 842,
        blocks: [
          block(0, "Introduction", "heading"),
          block(1, "The quick brown fox jumps\nover the lazy dog. A well-\nknown sentence."),
        ],
      },
      { number: 2, width: 595, height: 842, blocks: [] },
      {
        number: 3, width: 595, height: 842,
        blocks: [block(0, "Conclusion", "heading"), block(1, "The fox rests.")],
      },
    ],
    ...overrides,
  };
  return {
    id: "a".repeat(32),
    filename: "guide.pdf",
    file_type: "pdf",
    size_bytes: 1000,
    page_count: content.page_count,
    word_count: content.word_count,
    title: content.title,
    created_at: "2026-12-11T00:00:00Z",
    warnings: content.warnings,
    content,
  };
}
