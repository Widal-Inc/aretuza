// Made by scripts/macos-assets.mjs from src/ui/logo.js. Do not change it by hand: run
// `node scripts/macos-assets.mjs` again after a change of the mark.

/// The Aretuza mark as pixel rows, the same drawing as the board's logo: T is the tower and its ring, G the
/// globe, and . is nothing. The menu bar icon is drawn from these rows.
public enum Mark {
    /// The mark drawn at 16 pixels, for a screen at normal resolution.
    public static let rows16: [String] = [
        ".......TT.......",
        ".......TT.......",
        "......TTTT......",
        "......TTTT......",
        ".....TT..TT.....",
        ".....TT..TT.....",
        "....TT....TT....",
        "....TT.GG.TT....",
        "...TT..GG..TT...",
        ".T............T.",
        ".TTTTTTTTTTTTTT.",
        ".....TTTTTT.....",
        "..TT........TT..",
        ".TTT........TTT.",
        ".TTT........TTT.",
        "TTT..........TTT",
    ]

    /// The mark drawn at 32 pixels, for a Retina screen.
    public static let rows32: [String] = [
        "..............TTTT..............",
        "..............TTTT..............",
        "..............TTTT..............",
        ".............TTTTTT.............",
        ".............TTTTTT.............",
        "............TTTTTTTT............",
        "............TTT..TTT............",
        "...........TTTT..TTTT...........",
        "...........TTTT..TTTT...........",
        "..........TTTT....TTTT..........",
        "..........TTTT....TTTT..........",
        ".........TTTT......TTTT.........",
        ".........TTTT......TTTT.........",
        ".........TTTT......TTTT.........",
        "........TTTT..GGGG..TTTT........",
        "........TTTT.GGGGGG.TTTT........",
        ".......TTTT..GGGGGG..TTTT.......",
        ".......TTTT..GGGGGG..TTTT.......",
        "...TT.TTTTT..GGGGGG..TTTTT.TT...",
        ".TTT.....TT...GGGG...TT.....TTT.",
        "..TTTTTTT..............TTTTTTT..",
        "...TTTTTTTTTTTTTTTTTTTTTTTTTT...",
        "......TTTTTTTTTTTTTTTTTTTT......",
        "....TT....................TT....",
        "...TTTTT................TTTTT...",
        "...TTTTT................TTTTT...",
        "...TTTTT................TTTTT...",
        "..TTTTTT................TTTTTT..",
        "..TTTTTT................TTTTTT..",
        ".TTTTTT..................TTTTTT.",
        ".TTTTTT..................TTTTTT.",
        "TTTTTT....................TTTTTT",
    ]
}
