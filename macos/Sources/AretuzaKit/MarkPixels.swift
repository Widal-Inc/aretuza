/// The menu bar icon's pixels from the mark's rows. A menu bar icon is a template: only how opaque each
/// pixel is counts, and macOS colours it to suit a light or a dark menu bar.
extension Mark {
    /// The rows at `size` pixels: 16 or 32.
    public static func rows(_ size: Int) -> [String] {
        size >= 32 ? rows32 : rows16
    }

    /// How opaque each pixel is, 0 or 255, row after row from the top. The tower, its ring and the globe are
    /// all opaque: the globe stands apart from the tower by the gap around it.
    public static func alpha(_ size: Int) -> [UInt8] {
        rows(size).flatMap { row in row.utf8.map { $0 == UInt8(ascii: ".") ? 0 : 255 } }
    }
}
