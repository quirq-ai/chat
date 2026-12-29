// A clip's sound track on its own, for speech-to-text. Only the sound needs to reach the gateway, and it
// is a small part of a clip: a 30 MB phone clip carries about 250 KB of sound. Sending the whole clip
// took seconds, because the app reaches the gateway over the internet at about 1-2 MB/s.
//
// The track's packets are copied as they are, not decoded and encoded again (the server has no audio
// decoder), into a file the speech server reads: AAC, MP3 and the like in an .m4a, Opus and Vorbis in a
// .webm, PCM in a .wav. (Mediabunny's Conversion would want to decode Opus, so the copy is done here.)
import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  Input,
  Mp4OutputFormat,
  Output,
  type OutputFormat,
  WavOutputFormat,
  WebMOutputFormat,
} from "mediabunny";

export type Sound = { data: Uint8Array<ArrayBuffer>; mime: string; name: string };

/** The clip's sound track alone; "none" when the clip has no sound; null when it can't be taken out here. */
export async function soundOf(clip: Uint8Array): Promise<Sound | "none" | null> {
  const input = new Input({ source: new BufferSource(clip), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return "none";
    const codec = track.codec;
    if (!codec) return null;
    const [format, mime, name]: [OutputFormat, string, string] = codec.startsWith("pcm-")
      ? [new WavOutputFormat(), "audio/wav", "sound.wav"]
      : codec === "opus" || codec === "vorbis"
        ? [new WebMOutputFormat(), "audio/webm", "sound.webm"]
        : [new Mp4OutputFormat(), "audio/mp4", "sound.m4a"];
    if (!format.getSupportedAudioCodecs().includes(codec)) return null; // it would have to be re-encoded
    const output = new Output({ format, target: new BufferTarget() });
    const source = new EncodedAudioPacketSource(codec);
    output.addAudioTrack(source);
    await output.start();
    const decoderConfig = await track.getDecoderConfig();
    if (!decoderConfig) {
      await output.cancel();
      return null;
    }
    let first = true;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      await source.add(packet, first ? { decoderConfig } : undefined);
      first = false;
    }
    if (first) {
      await output.cancel();
      return "none"; // a sound track with nothing in it
    }
    source.close();
    await output.finalize();
    const buffer = (output.target as BufferTarget).buffer;
    return buffer && buffer.byteLength > 0 ? { data: new Uint8Array(buffer), mime, name } : null;
  } catch {
    return null; // a container or track it can't read: the caller sends the whole clip, as before
  } finally {
    input.dispose();
  }
}
