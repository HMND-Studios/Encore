import Foundation

// A cover in an ID3v2.3 APIC frame followed by silent MPEG-1 Layer III frames.
// Used by the native suite and ephemeral WebKit walkthrough, never registered
// in the player's library.
func audioFixture(cover: Data, mime: String) -> Data {
    let picture = Data([0]) + Data(mime.utf8) + Data([0, 3, 0]) + cover
    var size = UInt32(picture.count).bigEndian
    let frame = Data("APIC".utf8) + Data(bytes: &size, count: 4) + Data([0, 0]) + picture
    let length = [21, 14, 7, 0].map { UInt8((frame.count >> $0) & 127) }
    var audio = Data([0x49, 0x44, 0x33, 3, 0, 0]) + Data(length) + frame
    for _ in 0..<20 {
        audio += Data([0xff, 0xfb, 0x90, 0x64]) + Data(count: 413)
    }
    return audio
}
