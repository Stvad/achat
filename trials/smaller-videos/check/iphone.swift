// Writes a video the way an iPhone does: HEVC in 10 bits, HLG with Dolby Vision 8.4 where this Mac can, on its side,
// with stereo AAC, the place in its tags and in a track of its own. Usage: swift iphone.swift <file> <seconds>
import AVFoundation
import VideoToolbox

let url = URL(fileURLWithPath: CommandLine.arguments[1])
let seconds = Int(CommandLine.arguments[2])!
let (width, height, fps) = (3840, 2160, 30)
try? FileManager.default.removeItem(at: url)
let writer = try AVAssetWriter(outputURL: url, fileType: .mov)

let place = AVMutableMetadataItem()
place.identifier = .quickTimeMetadataLocationISO6709
place.dataType = kCMMetadataDataType_QuickTimeMetadataLocation_ISO6709 as String
place.value = "+10.1234+020.5678+030.000/" as NSString
let made = AVMutableMetadataItem()
made.identifier = .quickTimeMetadataCreationDate
made.dataType = kCMMetadataBaseDataType_UTF8 as String
made.value = "2026-01-02T03:04:05+0000" as NSString
writer.metadata = [place, made]

let video = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.hevc, AVVideoWidthKey: width, AVVideoHeightKey: height,
  AVVideoColorPropertiesKey: [
    AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_2020,
    AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_2100_HLG,
    AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_2020,
  ],
  AVVideoCompressionPropertiesKey: [
    AVVideoProfileLevelKey: kVTProfileLevel_HEVC_Main10_AutoLevel as String,
    AVVideoAverageBitRateKey: 50_000_000,
    kVTCompressionPropertyKey_HDRMetadataInsertionMode as String: kVTHDRMetadataInsertionMode_Auto as String,
  ],
])
video.transform = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: CGFloat(height), ty: 0) // held upright
let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: video, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange,
  kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
])
let sound = AVAssetWriterInput(mediaType: .audio, outputSettings: [
  AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192_000,
])
var description: CMFormatDescription?
CMMetadataFormatDescriptionCreateWithMetadataSpecifications(allocator: nil, metadataType: kCMMetadataFormatType_Boxed, metadataSpecifications: [[
  kCMMetadataFormatDescriptionMetadataSpecificationKey_Identifier: "mdta/com.apple.quicktime.location.ISO6709",
  kCMMetadataFormatDescriptionMetadataSpecificationKey_DataType: kCMMetadataDataType_QuickTimeMetadataLocation_ISO6709 as String,
]] as CFArray, formatDescriptionOut: &description)
let track = AVAssetWriterInput(mediaType: .metadata, outputSettings: nil, sourceFormatHint: description)
let places = AVAssetWriterInputMetadataAdaptor(assetWriterInput: track)
for input in [video, sound, track] { input.expectsMediaDataInRealTime = false; writer.add(input) }
guard writer.startWriting() else { fatalError("\(writer.error!)") }
writer.startSession(atSourceTime: .zero)

/// The number of the picture as ten squares along the top, white at the beginning of each second, a slope of grey below.
func draw(_ n: Int, _ buffer: CVPixelBuffer) {
  CVPixelBufferLockBaseAddress(buffer, [])
  let luma = CVPixelBufferGetBaseAddressOfPlane(buffer, 0)!, row = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
  var top = [UInt16](repeating: 0, count: width), rest = top
  for x in 0..<width {
    top[x] = UInt16(x * 10 / width < 10 && n >> (x * 10 / width) & 1 == 1 ? 721 : 64) << 6 // 721 is the white of HLG
    rest[x] = UInt16(n % fps == 0 ? 721 : 64 + (x + n * 8) % width * 400 / width) << 6
  }
  for y in 0..<height { (luma + y * row).copyMemory(from: y < height / 8 ? top : rest, byteCount: width * 2) }
  let chroma = CVPixelBufferGetBaseAddressOfPlane(buffer, 1)!, chromaRow = CVPixelBufferGetBytesPerRowOfPlane(buffer, 1)
  var colour = [UInt16](repeating: 512 << 6, count: width)
  for x in stride(from: width / 2, to: width, by: 2) { colour[x] = 420 << 6; colour[x + 1] = 640 << 6 } // orange on the right
  let grey = [UInt16](repeating: 512 << 6, count: width)
  for y in 0..<height / 2 { (chroma + y * chromaRow).copyMemory(from: y < height / 16 || n % fps == 0 ? grey : colour, byteCount: width * 2) }
  CVPixelBufferUnlockBaseAddress(buffer, [])
}

/// A tenth of a second of sound: a beep for the first twentieth of each second.
func beep(_ n: Int) -> CMSampleBuffer {
  let count = 4800
  var samples = [Int16](repeating: 0, count: count * 2)
  if n % 10 == 0 { for i in 0..<2400 { let v = Int16(20000 * sin(Double(i) * 2 * .pi * 1000 / 48000)); samples[i * 2] = v; samples[i * 2 + 1] = v } }
  var format: CMAudioFormatDescription?
  var basic = AudioStreamBasicDescription(mSampleRate: 48000, mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked, mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4, mChannelsPerFrame: 2, mBitsPerChannel: 16, mReserved: 0)
  CMAudioFormatDescriptionCreate(allocator: nil, asbd: &basic, layoutSize: 0, layout: nil, magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &format)
  var block: CMBlockBuffer?
  CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: count * 4, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: count * 4, flags: 0, blockBufferOut: &block)
  CMBlockBufferReplaceDataBytes(with: samples, blockBuffer: block!, offsetIntoDestination: 0, dataLength: count * 4)
  var buffer: CMSampleBuffer?
  CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block!, formatDescription: format!, sampleCount: count, presentationTimeStamp: CMTime(value: CMTimeValue(n * count), timescale: 48000), packetDescriptions: nil, sampleBufferOut: &buffer)
  return buffer!
}

let group = DispatchGroup()
func feed(_ input: AVAssetWriterInput, _ count: Int, _ add: @escaping (Int) -> Bool) {
  var n = 0
  group.enter()
  input.requestMediaDataWhenReady(on: DispatchQueue(label: "\(count)")) {
    while input.isReadyForMoreMediaData {
      if n == count { input.markAsFinished(); group.leave(); return }
      guard add(n) else { fatalError("\(String(describing: writer.error))") }
      n += 1
    }
  }
}
feed(video, seconds * fps) { n in
  var buffer: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, pixels.pixelBufferPool!, &buffer)
  draw(n, buffer!)
  return pixels.append(buffer!, withPresentationTime: CMTime(value: CMTimeValue(n), timescale: CMTimeScale(fps)))
}
feed(sound, seconds * 10) { n in sound.append(beep(n)) }
feed(track, seconds) { n in
  places.append(AVTimedMetadataGroup(items: [place], timeRange: CMTimeRange(start: CMTime(value: CMTimeValue(n), timescale: 1), duration: CMTime(value: 1, timescale: 1))))
}
group.wait()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
if writer.status != .completed { fatalError("\(writer.error!)") }
