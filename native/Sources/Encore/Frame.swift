import Foundation

public enum Frame {
    public static let maxBytes = 4096
    public enum Failure: Error { case invalidLength, incompatibleVersion }
    /// Network.framework consumes this header separately so it never buffers an unbounded body.
    public static func header(for count: Int) throws -> Data {
        guard (1...maxBytes).contains(count) else { throw Failure.invalidLength }
        return withUnsafeBytes(of: UInt32(count).bigEndian) { Data($0) }
    }

    public static func length(_ header: Data) throws -> Int {
        guard header.count == 4 else { throw Failure.invalidLength }
        let size = header.reduce(0) { ($0 << 8) | Int($1) }
        guard (1...maxBytes).contains(size) else { throw Failure.invalidLength }
        return size
    }

}

/// Incremental TCP framing. Keep only the partial header or the current bounded body.
public struct FrameParser: Sendable {
    private var buffer = Data()
    private var length: Int?
    public init() {}

    public mutating func consume(_ data: Data) throws -> [Data] {
        var input = data
        var bodies = [Data]()
        while !input.isEmpty {
            let target = length ?? 4
            let take = min(input.count, target - buffer.count)
            buffer.append(input.prefix(take))
            input = input.dropFirst(take)
            guard buffer.count == target else { break }
            let complete = buffer
            buffer = Data()
            if length == nil {
                length = try Frame.length(complete)
            } else {
                bodies.append(complete)
                length = nil
            }
        }
        return bodies
    }
}

public typealias DuoFrameParser = FrameParser
