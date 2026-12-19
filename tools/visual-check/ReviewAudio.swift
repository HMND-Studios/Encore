import AVFoundation

/// Optional listening copies of just the original house arrangements. This
/// harness has no microphone, streaming source or user library inputs.
func exportHouseSet(to destination: URL) throws {
    for demo in LocalTrackEngine.builtInDemos {
        let score = HouseScore(demo)
        let mix = try HouseRenderer.render(score)
        let url = destination.appendingPathComponent(demo.info.id + ".m4a")
        let file = try AVAudioFile(forWriting: url, settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVEncoderBitRateKey: 224_000,
            AVSampleRateKey: HouseRenderer.sampleRate,
            AVNumberOfChannelsKey: 2,
        ])
        guard let data = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 8192),
              let pcm = data.floatChannelData else {
            throw NSError(domain: "House set export", code: 1)
        }
        for start in stride(from: 0, to: mix.bass.count, by: 8192) {
            let frames = min(8192, mix.bass.count - start)
            data.frameLength = AVAudioFrameCount(frames)
            for i in 0..<frames {
                let frame = start + i
                pcm[0][i] = mix.bass[frame] + mix.drumsL[frame] + mix.guitarL[frame]
                pcm[1][i] = mix.bass[frame] + mix.drumsR[frame] + mix.guitarR[frame]
            }
            try file.write(from: data)
        }
        file.close()
    }
}
