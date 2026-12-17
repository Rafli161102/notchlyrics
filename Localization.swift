import Foundation

enum AppLanguage: String, Codable, CaseIterable {
    case english = "en"
    case indonesian = "id"
    case japanese = "ja"
    case korean = "ko"
    case chineseSimplified = "zh-Hans"
    case spanish = "es"

    var displayName: String {
        switch self {
        case .english: return "English"
        case .indonesian: return "Bahasa Indonesia"
        case .japanese: return "日本語"
        case .korean: return "한국어"
        case .chineseSimplified: return "简体中文"
        case .spanish: return "Español"
        }
    }
}

enum L10n {
    static let didChangeNotification = Notification.Name("TouchBarLyricsLanguageDidChange")
    private static let defaultsKey = "appLanguage"

    static var currentLanguage: AppLanguage {
        get {
            if let raw = UserDefaults.standard.string(forKey: defaultsKey),
               let lang = AppLanguage(rawValue: raw) {
                return lang
            }
            return .english
        }
        set {
            let prev = currentLanguage
            UserDefaults.standard.set(newValue.rawValue, forKey: defaultsKey)
            if prev != newValue {
                NotificationCenter.default.post(name: didChangeNotification, object: newValue)
            }
        }
    }

    static func tr(_ key: String) -> String {
        let lang = currentLanguage
        if let entry = translations[key] {
            return entry[lang] ?? entry[.english] ?? key
        }
        return key
    }

    static func tr(_ key: String, _ args: CVarArg...) -> String {
        String(format: tr(key), arguments: args)
    }

    /// Translation tables split per language into Localization/<Language>.swift.
    private static let tablesByLanguage: [AppLanguage: [String: String]] = [
        .english: englishTranslations,
        .indonesian: indonesianTranslations,
        .japanese: japaneseTranslations,
        .korean: koreanTranslations,
        .chineseSimplified: chineseSimplifiedTranslations,
        .spanish: spanishTranslations
    ]

    /// Key -> language -> text, merged from the per-language files so
    /// existing lookups and completeness tests keep the same shape.
    static let translations: [String: [AppLanguage: String]] = {
        var merged: [String: [AppLanguage: String]] = [:]
        for lang in AppLanguage.allCases {
            guard let table = tablesByLanguage[lang] else { continue }
            for (key, value) in table {
                merged[key, default: [:]][lang] = value
            }
        }
        return merged
    }()
}
