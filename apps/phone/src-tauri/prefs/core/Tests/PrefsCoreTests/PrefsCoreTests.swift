import Foundation
import XCTest

@testable import PrefsCore

/// In-memory UserDefaults stand-in that records every key touched so tests never write to the Mac's real preferences.
final class MemoryPrefsBacking: PrefsBacking {
  var values: [String: String] = [:]
  var reads = 0
  var writes = 0
  var removes = 0

  func string(forKey defaultName: String) -> String? {
    reads += 1
    return values[defaultName]
  }

  func set(_ value: String, forKey defaultName: String) {
    writes += 1
    values[defaultName] = value
  }

  func removeObject(forKey defaultName: String) {
    removes += 1
    values.removeValue(forKey: defaultName)
  }
}

final class PrefsCoreTests: XCTestCase {
  func testDefaultsMatchSchema() {
    XCTAssertEqual(MobilePrefs.defaults.theme, .system)
    XCTAssertEqual(MobilePrefs.defaults.oledDark, false)
    XCTAssertEqual(MobilePrefs.defaults.textSize, .medium)
    XCTAssertEqual(MobilePrefs.defaults.pinnedTabs, [])
    XCTAssertEqual(MobilePrefs.defaults.pinnedIds, [])
    XCTAssertEqual(MobilePrefs.defaults.tabLabels, false)
    XCTAssertNil(MobilePrefs.defaults.activeWorkspace)
    XCTAssertEqual(
      MobilePrefs.allowedKeys,
      ["theme", "oledDark", "textSize", "pinnedTabs", "pinnedIds", "tabLabels", "activeWorkspace"]
    )
  }

  func testAllAllowedEnumValuesAndBoundaryPinsRoundTrip() throws {
    let allTabs: [PinnableTab] = [
      .needs, .team, .projects, .scheduled, .code,
      .plugins, .customize, .machines, .activity, .shops,
    ]
    XCTAssertEqual(Set(PinnableTab.allCases), Set(allTabs))

    let maxLenId = String(repeating: "A", count: 80)
    let maxWorkspaceId = "legacy." + String(repeating: "w", count: 121)
    let twentyIds = (1...20).map { "thread:shop_\($0)-Az09" }
    let full = MobilePrefs(
      theme: .dark,
      oledDark: true,
      textSize: .large,
      pinnedTabs: [.needs, .code],
      pinnedIds: [maxLenId] + Array(twentyIds.dropLast()),
      tabLabels: true,
      activeWorkspace: maxWorkspaceId
    )

    let encoded = try PrefsCodec.encode(full)
    let decoded = try PrefsCodec.decodeStrict(encoded)
    XCTAssertEqual(decoded, full)

    // Null activeWorkspace round-trips as explicit JSON null and older 6-key documents decode cleanly.
    let encodedDefault = try PrefsCodec.encode(.defaults)
    XCTAssertTrue(encodedDefault.contains("\"activeWorkspace\":null"))
    XCTAssertEqual(try PrefsCodec.decodeStrict(encodedDefault), .defaults)
    XCTAssertEqual(try PrefsCodec.decodeStrict("{\"activeWorkspace\":null}"), .defaults)
    XCTAssertEqual(try PrefsCodec.decodeStrict("{\"activeWorkspace\":\"shop_1\"}").activeWorkspace, "shop_1")
    XCTAssertEqual(try PrefsCodec.decodeStrict("{\"activeWorkspace\":\"legacy.one\"}").activeWorkspace, "legacy.one")

    // Every single pinnable tab is accepted in strict decoding.
    for tab in allTabs {
      let prefs = try PrefsCodec.decodeStrict("{\"pinnedTabs\":[\"\(tab.rawValue)\"]}")
      XCTAssertEqual(prefs.pinnedTabs, [tab])
    }

    // Every theme and text size value is accepted in strict decoding.
    for theme in MobileTheme.allCases {
      let prefs = try PrefsCodec.decodeStrict("{\"theme\":\"\(theme.rawValue)\"}")
      XCTAssertEqual(prefs.theme, theme)
    }
    XCTAssertEqual(Set(MobileTextSize.allCases), [.small, .medium, .large, .largest])
    for size in MobileTextSize.allCases {
      let prefs = try PrefsCodec.decodeStrict("{\"textSize\":\"\(size.rawValue)\"}")
      XCTAssertEqual(prefs.textSize, size)
    }
  }

  func testStrictDecodeRejectsUnknownKeysAndSecrets() {
    let payloads = [
      "{\"theme\":\"dark\",\"token\":\"secret_123\"}",
      "{\"secret\":\"value\"}",
      "{\"chat\":\"customer order text\"}",
      "{\"__proto__\":{}}",
      "{\"v\":1,\"theme\":\"light\"}",
    ]
    for payload in payloads {
      XCTAssertThrowsError(try PrefsCodec.decodeStrict(payload), payload) { error in
        XCTAssertEqual(error as? PrefsError, .invalid)
      }
    }
  }

  func testStrictDecodeRejectsMalformedNonObjectAndOversizedPayloads() {
    let oversized = "{\"pinnedIds\":[\"" + String(repeating: "a", count: 4096) + "\"]}"
    let payloads = [
      "",
      "{not json",
      "[]",
      "null",
      "\"dark\"",
      "123",
      "true",
      oversized,
    ]
    for payload in payloads {
      XCTAssertThrowsError(try PrefsCodec.decodeStrict(payload), payload) { error in
        XCTAssertEqual(error as? PrefsError, .invalid)
      }
    }
  }

  func testStrictDecodeRejectsNonBooleanNumbersAndBadEnums() {
    // Foundation's JSONSerialization bridges 1/0 and true/false to NSNumber; strictBool must reject 1 and 0.
    let payloads = [
      "{\"oledDark\":1}",
      "{\"oledDark\":0}",
      "{\"oledDark\":\"true\"}",
      "{\"oledDark\":null}",
      "{\"tabLabels\":1}",
      "{\"tabLabels\":0}",
      "{\"tabLabels\":\"false\"}",
      "{\"theme\":\"oled\"}",
      "{\"theme\":1}",
      "{\"theme\":null}",
      "{\"textSize\":\"xlarge\"}",
      "{\"textSize\":14}",
      "{\"textSize\":null}",
    ]
    for payload in payloads {
      XCTAssertThrowsError(try PrefsCodec.decodeStrict(payload), payload) { error in
        XCTAssertEqual(error as? PrefsError, .invalid)
      }
    }
  }

  func testStrictDecodeRejectsInvalidPinnedTabsAndIds() {
    let tooManyIds = (1...21).map { "\"id_\($0)\"" }.joined(separator: ",")
    let longId = String(repeating: "x", count: 81)
    let longWorkspaceId = String(repeating: "w", count: 129)
    let payloads = [
      "{\"pinnedTabs\":[\"home\"]}",
      "{\"pinnedTabs\":[\"manut\"]}",
      "{\"pinnedTabs\":[\"more\"]}",
      "{\"pinnedTabs\":[\"needs\",\"team\",\"code\"]}",
      "{\"pinnedTabs\":[\"needs\",\"needs\"]}",
      "{\"pinnedTabs\":\"needs\"}",
      "{\"pinnedTabs\":[1]}",
      "{\"pinnedIds\":[\"\"]}",
      "{\"pinnedIds\":[\"\(longId)\"]}",
      "{\"pinnedIds\":[\"hello world\"]}",
      "{\"pinnedIds\":[\"line1\\nline2\"]}",
      "{\"pinnedIds\":[\"แชท_1\"]}",
      "{\"pinnedIds\":[\"https://manut.xyz\"]}",
      "{\"pinnedIds\":[\"jwt.header.sig\"]}",
      "{\"pinnedIds\":[\"a/b\"]}",
      "{\"pinnedIds\":[\"a=b\"]}",
      "{\"pinnedIds\":[\"dup\",\"dup\"]}",
      "{\"pinnedIds\":[\(tooManyIds)]}",
      "{\"pinnedIds\":\"id_1\"}",
      "{\"pinnedIds\":[123]}",
      "{\"activeWorkspace\":\"\"}",
      "{\"activeWorkspace\":\"\(longWorkspaceId)\"}",
      "{\"activeWorkspace\":\"Northlight Studio\"}",
      "{\"activeWorkspace\":\"https://manut.xyz\"}",
      "{\"activeWorkspace\":\"a/b\"}",
      "{\"activeWorkspace\":123}",
      "{\"activeWorkspace\":true}",
      "{\"activeWorkspace\":[]}",
    ]
    for payload in payloads {
      XCTAssertThrowsError(try PrefsCodec.decodeStrict(payload), payload) { error in
        XCTAssertEqual(error as? PrefsError, .invalid)
      }
    }
  }

  func testSanitizedDecodeStripsUnknownKeysAndInvalidValuesFailClosed() {
    let dirty = """
      {
        "theme": "dark",
        "oledDark": 1,
        "textSize": "huge",
        "pinnedTabs": ["needs", "home", "needs", "code", "shops"],
        "pinnedIds": ["ok:1", "has space", "\(String(repeating: "z", count: 81))", "ok:1", "ok_2", "a.b"],
        "tabLabels": true,
        "activeWorkspace": "has space",
        "accessToken": "never-keep",
        "chatWords": "hello from customer"
      }
      """
    let sanitized = PrefsCodec.decodeSanitized(dirty)
    XCTAssertEqual(sanitized.theme, .dark)
    XCTAssertEqual(sanitized.oledDark, false)
    XCTAssertEqual(sanitized.textSize, .medium)
    XCTAssertEqual(sanitized.pinnedTabs, [.needs, .code])
    XCTAssertEqual(sanitized.pinnedIds, ["ok:1", "ok_2"])
    XCTAssertEqual(sanitized.tabLabels, true)
    XCTAssertNil(sanitized.activeWorkspace)
    XCTAssertEqual(PrefsCodec.decodeSanitized("{\"activeWorkspace\":\"shop:ok-1\"}").activeWorkspace, "shop:ok-1")

    // Malformed and oversized inputs recover to defaults.
    XCTAssertEqual(PrefsCodec.decodeSanitized("{broken"), .defaults)
    XCTAssertEqual(PrefsCodec.decodeSanitized("[]"), .defaults)
    XCTAssertEqual(
      PrefsCodec.decodeSanitized("{\"theme\":\"dark\",\"pad\":\"" + String(repeating: "a", count: 5000) + "\"}"),
      .defaults
    )
  }

  func testInitSanitizesDirectSwiftConstruction() {
    let ids = (1...25).map { "id_\($0)" }
    let prefs = MobilePrefs(
      theme: .light,
      oledDark: false,
      textSize: .small,
      pinnedTabs: [.needs, .needs, .team, .code],
      pinnedIds: ["bad id", "id_1"] + ids,
      tabLabels: true,
      activeWorkspace: "bad workspace name"
    )
    XCTAssertEqual(prefs.pinnedTabs, [.needs, .team])
    XCTAssertEqual(prefs.pinnedIds.count, 20)
    XCTAssertEqual(prefs.pinnedIds.first, "id_1")
    XCTAssertEqual(prefs.pinnedIds.last, "id_20")
    XCTAssertNil(prefs.activeWorkspace)
  }

  func testDocumentReadsNilWithoutWritingAndPersistsCanonicalJSON() throws {
    let backing = MemoryPrefsBacking()
    let doc = PrefsDocument(backing: backing)

    XCTAssertNil(doc.read())
    XCTAssertEqual(backing.reads, 1)
    XCTAssertEqual(backing.writes, 0)

    try doc.write("{\"theme\":\"dark\",\"oledDark\":true,\"pinnedTabs\":[\"needs\"]}")
    XCTAssertEqual(backing.writes, 1)
    let stored = try XCTUnwrap(backing.values[PrefsDocument.storageKey])
    // Stored text is canonically re-encoded with all six allowlisted keys.
    XCTAssertEqual(try PrefsCodec.decodeStrict(stored), MobilePrefs(theme: .dark, oledDark: true, pinnedTabs: [.needs]))
    XCTAssertEqual(doc.read(), stored)
  }

  func testDocumentRejectsInvalidWriteWithoutClobberingExistingPrefs() throws {
    let backing = MemoryPrefsBacking()
    let doc = PrefsDocument(backing: backing)
    try doc.write("{\"theme\":\"light\",\"tabLabels\":true}")
    let before = backing.values[PrefsDocument.storageKey]

    XCTAssertThrowsError(try doc.write("{\"theme\":\"dark\",\"secret\":\"nope\"}")) { error in
      XCTAssertEqual(error as? PrefsError, .invalid)
    }
    XCTAssertEqual(backing.values[PrefsDocument.storageKey], before)
    XCTAssertEqual(backing.writes, 1)
  }

  func testDocumentReadSanitizesCorruptedStorageWithoutWritingBack() throws {
    let backing = MemoryPrefsBacking()
    backing.values[PrefsDocument.storageKey] = "{\"theme\":\"dark\",\"secret\":\"leak\",\"pinnedIds\":[\"ok-1\",\"bad id\"]}"
    let doc = PrefsDocument(backing: backing)

    let returned = try XCTUnwrap(doc.read())
    XCTAssertFalse(returned.contains("secret"))
    XCTAssertFalse(returned.contains("leak"))
    XCTAssertFalse(returned.contains("bad id"))
    XCTAssertEqual(try PrefsCodec.decodeStrict(returned), MobilePrefs(theme: .dark, pinnedIds: ["ok-1"]))
    XCTAssertEqual(backing.writes, 0)
  }

  func testDocumentRemoveIsIdempotentAndUsesDedicatedNamespace() throws {
    let backing = MemoryPrefsBacking()
    let doc = PrefsDocument(backing: backing)

    doc.remove()
    XCTAssertEqual(backing.removes, 1)

    try doc.write("{\"textSize\":\"large\"}")
    XCTAssertNotNil(backing.values[PrefsDocument.storageKey])
    doc.remove()
    XCTAssertNil(backing.values[PrefsDocument.storageKey])
    XCTAssertNil(doc.read())

    // Dedicated suite and key stay isolated from GoSpark's bundle ID (co.gogocash.gogocode).
    XCTAssertEqual(UserDefaultsBacking.suiteName, "xyz.manut.ios.prefs")
    XCTAssertEqual(PrefsDocument.storageKey, "xyz.manut.ios.mobilePrefs.v1")
  }
}
