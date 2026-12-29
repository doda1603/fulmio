import Foundation

/// The app and the widget speak German or English, whatever comes first in the languages of the Mac.
/// Condition and warning come from the server in the language of the account.
public enum Texts {
    public static let german = isGerman(Bundle.preferredLocalizations(from: ["en", "de"], forPreferences: Locale.preferredLanguages))

    static func isGerman(_ languages: [String]) -> Bool { languages.first == "de" }

    public static func say(_ de: String, _ en: String) -> String { german ? de : en }
}
