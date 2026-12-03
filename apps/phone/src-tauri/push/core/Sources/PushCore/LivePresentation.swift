import Foundation

/// The words, counts and symbol the Live Activity draws for one state, worked out here so the widget extension only lays
/// them out (gen/apple/ManutActivity). Nothing in a widget extension can be unit tested, and this is where the activity
/// could mislead, so `swift test` pins what each state says, as GoSpark's `RemoteActivityPresentation` is pinned.
///
/// Words are dictionary keys (`Word`), never text: the widget looks each up in its Localizable.strings, which
/// apps/phone/test/liveWords.test.ts writes from the app's four dictionaries (apps/desktop/src/i18n/<lang>/island.ts).
/// So every word the activity can show is one of a handful of status words, in the person's language, and nothing a
/// chat says can reach it.
///
/// Out of date means `isStale`, which iOS sets once the content's stale date passes. Each push the activity takes sets
/// it: 15 minutes after the relay made that push (apps/api/src/apns.ts, `ACTIVITY_STALE_SECONDS`), or the end of the
/// activity's eight hours if that is sooner, so a count that sends nothing, or whose push does not arrive, moves it no
/// further. Out-of-date content keeps its status word, drops its counts and says so: a count is the first thing to go
/// wrong once the Mac has gone quiet. "Done" is an ending, true as history, and is never marked out of date.
public struct LivePresentation: Hashable, Sendable {
  /// A key of the app's dictionaries (the `island` area).
  public enum Word: String, CaseIterable, Sendable {
    case needsYou = "island.needsYou"
    case workingShort = "island.workingShort"
    case working = "island.working"
    case done = "island.done"
    case stale = "island.stale"
  }

  /// How insistently a surface is drawn: a word rather than a colour, since this package has no SwiftUI.
  public enum Tone: String, Sendable {
    /// A chat waits on the person.
    case attention
    /// Buddy is working and nothing waits.
    case working
    /// Nothing to act on: done, or out of date.
    case quiet
  }

  /// One count with what it counts ("Needs you 2").
  public struct Count: Hashable, Sendable {
    public let word: Word
    public let value: Int
  }

  /// The only name the activity carries: the app's own, never a Mac's or a shop's. It stays in English everywhere, as
  /// the product's name does.
  public static let source = "Manut AI"

  /// The status word the activity leads with: "Needs you", "Buddy working" or "Done".
  public let title: Word
  /// The counts under it while current, a count of zero left out, so no line says "Working 0".
  public let counts: [Count]
  /// The one number the compact Dynamic Island has room for: chats that need the person, or else chats working. Nil
  /// when done or out of date.
  public let count: Int?
  /// "Not up to date", in place of the counts, once out of date.
  public let note: Word?
  /// An SF Symbol's name.
  public let symbol: String
  public let tone: Tone
  public let isStale: Bool

  /// - Parameter isStale: the activity context's `isStale`.
  public init(state: LiveState, isStale: Bool) {
    let stale = isStale && state.isOngoing
    self.isStale = stale
    switch state.status {
    case .needsYou:
      title = .needsYou
      symbol = "hand.raised.fill"
    case .working:
      title = .working
      symbol = "ellipsis.circle.fill"
    case .done:
      title = .done
      symbol = "checkmark.circle.fill"
    }
    tone = stale ? .quiet : Self.tone(state.status)
    if stale {
      counts = []
      count = nil
      note = .stale
    } else {
      var shown: [Count] = []
      if state.needsYou > 0 { shown.append(Count(word: .needsYou, value: state.needsYou)) }
      if state.working > 0 { shown.append(Count(word: .workingShort, value: state.working)) }
      counts = shown
      count = state.needsYou > 0 ? state.needsYou : state.working > 0 ? state.working : nil
      note = nil
    }
  }

  private static func tone(_ status: LiveState.Status) -> Tone {
    switch status {
    case .needsYou: .attention
    case .working: .working
    case .done: .quiet
    }
  }
}
