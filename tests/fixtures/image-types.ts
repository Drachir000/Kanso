/*
 * Small images of kinds that are hard to write by hand. All of them are 24 x 16 pixels and show a
 * gradient from red to blue. Made once with ImageMagick 7.
 */
const decode = (mimeType: string, ...lines: string[]) => ({
  mimeType,
  bytes: new Uint8Array(Buffer.from(lines.join(''), 'base64')),
  width: 24,
  height: 16,
});

export const WEBP = decode(
  'image/webp',
  'UklGRkwAAABXRUJQVlA4TEAAAAAvF8ADAH8AEIT/cQsT8ff/+U+WAVVk21BBBRVUUEEFFVRQQQUVVFBBBRX8bYaI/ufn',
  '4+Xh5uLkYGdjZWFmYmQg',
);

export const AVIF = decode(
  'image/avif',
  'AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAA',
  'AAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAADQAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABh',
  'djAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgUBsAAAAABRpc3BlAAAAAAAAABgAAAAQAAAA',
  'EHBpeGkAAAAAAwwMDAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAA8bWRhdBIACglYEO/taAhoNwgyJRrHh4XhzzzzwoAA',
  'AK6yPhc7LGxzf2RdmoBAyWP/sUPO+TUdvII=',
);

export const GIF = decode(
  'image/gif',
  'R0lGODlhGAAQAPIAAOYAGqIAXncAiFUAqhoA5gAAAAAAAAAAACH5BAAAAAAALAAAAAAYABAAAAMwCLrc/jDKSWsLOOvN',
  'u/9gKI6bYJ5oqp5DO7Cm68azbN94ru9E7//AoHBILBqPSGACADs=',
);

/** Four colour channels, as used for printing. */
export const CMYK_JPEG = decode(
  'image/jpeg',
  '/9j/7gAOQWRvYmUAZAAAAAAC/9sAQwANCQoLCggNCwoLDg4NDxMgFRMSEhMnHB4XIC4pMTAuKS0sMzpKPjM2RjcsLUBX',
  'QUZMTlJTUjI+WmFaUGBKUVJP/9sAQwEODg4TERMmFRUmTzUtNU9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09P',
  'T09PT09PT09PT09PT09PT09P/8AAFAgAEAAYBAEiAAIRAQMRAQQiAP/EABYAAQEBAAAAAAAAAAAAAAAAAAAFBv/EABwQ',
  'AAEEAwEAAAAAAAAAAAAAAAABFWKhAhNRUv/EABUBAQEAAAAAAAAAAAAAAAAAAAAG/8QAFxEAAwEAAAAAAAAAAAAAAAAA',
  'AAMVFv/aAA4EAQACEQMRBAAAPwCzvTo3p0pN2HlA3YeUJ7RNJaC41T/Ow/zsMEKDBCibvToKTdh5QDRNEFwf52AwQoH/',
  '2Q==',
);

/** 16 bits per channel. */
export const DEEP_PNG = decode(
  'image/png',
  'iVBORw0KGgoAAAANSUhEUgAAABgAAAAQEAIAAADT1vSBAAAANElEQVRIx+3WQQ0AMAjAwJLMAP5FIoHJgJBWwT0b3azq',
  'VUHmNEOQIEGCphmCBB0GBcCmBfnmryA3HvkofAAAAABJRU5ErkJggg==',
);
