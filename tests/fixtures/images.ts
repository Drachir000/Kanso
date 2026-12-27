import { createHash } from 'node:crypto';
import { createPng } from './png';

/** An image together with everything that tests compare it by. */
export interface TestImage {
  name: string;
  bytes: Uint8Array;
  width: number;
  height: number;
  sha256: string;
}

export const sha256Of = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

const describe = (image: Omit<TestImage, 'sha256'>): TestImage => ({
  ...image,
  sha256: sha256Of(image.bytes),
});

/** A detailed illustration with metadata. */
export const PLATE = describe({
  name: 'plate-01.png',
  width: 480,
  height: 720,
  bytes: createPng(
    480,
    720,
    (x, y) => [(x * y) % 256, (x * 3 + y) % 256, ((x ^ y) * 5) % 256],
    'Drawn for the tests of Kanso',
  ),
});

/** A real JPEG, made once with ImageMagick. Its name needs encoding inside of a book. */
export const PHOTO = describe({
  name: 'photo 02.jpg',
  width: 96,
  height: 64,
  bytes: new Uint8Array(
    Buffer.from(
      [
        '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVk',
        'VGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8',
        'fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wAARCABAAGADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAQG/8',
        'QAFRABAQAAAAAAAAAAAAAAAAAAABL/xAAYAQEAAwEAAAAAAAAAAAAAAAAAAQMFBP/EABYRAQEBAAAAAAAAAAAAAAAA',
        'AAASE//aAAwDAQACEQMRAD8AysEKIIaOiJTwQogg0JTwQogg0JTwQogg0JTwQogg0JTwQogg0JUQQoghn6L5TwQogg',
        '0JTwQogg0JTwQogg0JTwQogg0JTwQogg0JUQQoghwaL5TwQogg0JTwQogg0JTwQogg0JTwQogg0JTwQogg0JUQQpgh',
        'n6LpTQQpgg0JTQQpgg0JTQQpgg0JTQQpgg0JTQQpgg0Jf//Z',
      ].join(''),
      'base64',
    ),
  ),
});
