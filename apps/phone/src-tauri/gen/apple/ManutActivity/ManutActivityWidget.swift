import ActivityKit
import PushCore
import SwiftUI
import WidgetKit

/// The Live Activity's widget extension (item 242): the one thing it holds is the activity on the Lock Screen and in the
/// Dynamic Island, saying whether Buddy needs the person, is working, or is done, with the counts. There are no Home
/// Screen widgets: a widget refreshes on WidgetKit's schedule, with nothing to refresh from, so it could only show
/// something old.
@main
struct ManutActivityBundle: WidgetBundle {
  var body: some Widget {
    ManutActivityWidget()
  }
}

/// Every word comes from PushCore's `LivePresentation`, which `swift test` pins, and is looked up in this extension's
/// Localizable.strings (apps/phone/test/liveWords.test.ts writes them from the app's four dictionaries); these views only
/// lay it out. Status words and counts only: there is nothing else in the content to show. There are no buttons; tapping
/// anywhere opens the app, which is what iOS does for an activity with no link.
struct ManutActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: ManutActivityAttributes.self) { context in
      LockScreenView(presentation: Self.presentation(context))
        .activityBackgroundTint(nil)
    } dynamicIsland: { context in
      Self.island(Self.presentation(context))
    }
  }

  private static func presentation(_ context: ActivityViewContext<ManutActivityAttributes>) -> LivePresentation {
    LivePresentation(state: context.state, isStale: context.isStale)
  }

  private static func island(_ p: LivePresentation) -> DynamicIsland {
    DynamicIsland {
      DynamicIslandExpandedRegion(.leading) {
        Symbol(presentation: p).font(.title2)
      }
      DynamicIslandExpandedRegion(.trailing) {
        if let count = p.count {
          Text(verbatim: "\(count)")
            .font(.title2.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(p.tone.color)
        }
      }
      DynamicIslandExpandedRegion(.center) {
        Word(p.title)
          .font(.headline)
          .lineLimit(1)
          .minimumScaleFactor(0.75)
      }
      DynamicIslandExpandedRegion(.bottom) {
        Detail(presentation: p)
          .font(.caption)
          .foregroundStyle(.secondary)
      }
    } compactLeading: {
      Symbol(presentation: p)
    } compactTrailing: {
      // The count while there is one; "Done" once work ends. Out of date, the grey symbol alone says it.
      if let count = p.count {
        Text(verbatim: "\(count)")
          .monospacedDigit()
          .foregroundStyle(p.tone.color)
      } else if p.title == .done {
        Word(.done)
          .font(.caption.weight(.semibold))
          .lineLimit(1)
          .minimumScaleFactor(0.7)
          .foregroundStyle(p.tone.color)
      }
    } minimal: {
      Symbol(presentation: p)
    }
    .keylineTint(p.tone.color)
  }
}

/// The Lock Screen, and the banner on an iPhone without a Dynamic Island.
struct LockScreenView: View {
  let presentation: LivePresentation

  var body: some View {
    HStack(alignment: .center, spacing: 12) {
      Symbol(presentation: presentation).font(.title2)
      VStack(alignment: .leading, spacing: 2) {
        Text(verbatim: LivePresentation.source)
          .font(.caption.weight(.semibold))
          .foregroundStyle(.secondary)
        Word(presentation.title).font(.headline)
        Detail(presentation: presentation)
          .font(.subheadline)
          .foregroundStyle(.secondary)
      }
      Spacer(minLength: 8)
      if let count = presentation.count {
        Text(verbatim: "\(count)")
          .font(.title.weight(.semibold))
          .monospacedDigit()
          .foregroundStyle(presentation.tone.color)
      }
    }
    .padding(16)
  }
}

/// The counts ("Needs you 2  Working 1"), or "Not up to date" in their place.
private struct Detail: View {
  let presentation: LivePresentation

  var body: some View {
    if let note = presentation.note {
      Word(note).lineLimit(1)
    } else if !presentation.counts.isEmpty {
      HStack(spacing: 12) {
        ForEach(presentation.counts, id: \.word) { count in
          HStack(spacing: 4) {
            Word(count.word)
            Text(verbatim: "\(count.value)").monospacedDigit()
          }
        }
      }
      .lineLimit(1)
    }
  }
}

/// One of the dictionary's words, looked up in this extension's Localizable.strings.
private struct Word: View {
  let word: LivePresentation.Word

  init(_ word: LivePresentation.Word) {
    self.word = word
  }

  var body: some View {
    Text(LocalizedStringKey(word.rawValue))
  }
}

/// The status's symbol, which says nothing the words beside it do not, so VoiceOver skips it.
private struct Symbol: View {
  let presentation: LivePresentation

  var body: some View {
    Image(systemName: presentation.symbol)
      .foregroundStyle(presentation.tone.color)
      .accessibilityHidden(true)
  }
}

private extension LivePresentation.Tone {
  var color: Color {
    switch self {
    case .attention: .orange
    case .working: .cyan
    case .quiet: .gray
    }
  }
}
