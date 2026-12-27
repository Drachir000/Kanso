/*
 * 7z archives. Writing LZMA in a test is not worth it, so these were made once with 7-Zip 26 from
 * the files of `synthetic-comic.ts` (`7z a -mx=9 -m0=lzma2`).
 */
const decode = (...lines: string[]) => new Uint8Array(Buffer.from(lines.join(''), 'base64'));

/**
 * "The Glass Orchard" by Aki Sora: the pages and paths of `comicFiles()`, packed together as one
 * block. The hashes belong to the files inside, because another version of Node.js may compress the
 * same PNG differently.
 */
export const SOLID_7Z = {
  bytes: decode(
    'N3q8ryccAATGsEZhpgMAAAAAAAAjAAAAAAAAAM6aJH/gA+4DDV0AHg/LhxHYzmaRD4Meyv17M9R/6bfaKDF2JWYgTSoJ',
    'bYm6XYkbkElKQJBx/Gu+CMtOKWR6WI5l6t1ZwgEixd3QJQQaD8Cwg/GT/wPpGwAAMaQDWHLXgQjiaxpVEbGbKqGp3WF2',
    'vp0zhzWmADuMQMQ8x1xP0qD/FJXnUFv2K68Lzo6V8iiShZ91yt96PRoiALeZyLip/b+uW+ethD8PsM71njiM1VG6nSNZ',
    'JIpL051BTSNwnzOVMwwghVWFaWLBCZDGnupwmdBQ5lzUQIOaq/BMgZq6CKebsg61wxJROO8azIVYRvBIsO9OWSY17HF+',
    'e6F9Hu3ZUFJfQko3pipmp9o7s9UtrsP+h+lc6GIXmfDb/mfiQSFYkQY48SBU3RUCxbbxxa4L1oXhW4PoQX3m62/GQ5Y/',
    'yjFMydgw/IKEa2mTWMFScGWMQMnKWRjsE9boHiEMmH4J0J60MgMmhretUI2qpXKsOgVyw6dcKtcvx/YkYyF74/jfBzjs',
    'La+44DP7fikJZfmyYisqD+SPywgZkrqFsYDGtTqgcJ+R6dl58wIVpH8HpdVHsvVJlZK4pufvtRpal8Z4ddeaVsDZpusd',
    'f4nH6E7jQv93VbHJo14uo1V9qUZSt5PYBlPXX57vq7+QzRD+BOug+IxFRn0aeciUrZ3Wm1zhGB3UsiwBy//N/DJbuWc5',
    'MDSlzwPyLiMjMsc22TkMO0dpIeQj4QSRNL+20uN0ww5jEOeTL1HylmyJLzY2nd2nf9F1ak4iPQ/rew1TBkVHcrOdKrsY',
    '1jigfpGQLA4YjkLcScTx0qmqUpkYCifkNTQKk9T7TH+fVcKTfbAY1dXYMTeSsLScJj33C789hM1SGE+qNPfDDWoCzLwE',
    'O9ogrG6Jch9j7eth863hoPcmtXYgyf9+sYzhb5iLowT7vpx44Oh+UtFlpOYqD/xKn0zLwiT0M8qGNWR7VdpUIN0nXYjs',
    '3c1K0TOUU8oWJd359lg/R0vettiGXh5pzJm6drhNssJphWZGyA0B5hMVo+ePOnNTNi9JAsi0qjC7t9WWAAAAAIEzB64P',
    '1U5J8nnGZtqN8/MDo9DAmc/QBWnnWaG8rovO1zgDmhbucIWccn3s+IdBj8YelkwjubCemek0Xwk4Xejw/KVR/tFHFT/H',
    '+4LVWNfpinBV2mqqJU2isT8jhZNhZBxgUWLvR3G8BFXuUdZfT5AeoaEez/9fdIK6GGoZ+GiBnRSi9yoNOYccUpXNsTTL',
    'FwaDFQEJgJEABwsBAAEjAwEBBV0AEAAADIDyCgFj5I/ZAAA=',
  ),
  pages: [
    {
      path: 'cover.png',
      sha256: '7983792ec208da60a651e95bc25c90048c47414430ffde671f20459901696455',
    },
    {
      path: 'ch01/page2.png',
      sha256: '29886de763a9625f69a925568b34060dab2d2764ebe1b93cfbb0387659610deb',
    },
    {
      path: 'ch01/page10.png',
      sha256: 'b7cc2059ea8d74340592dda520d369aa80f3432bc4964ec8b0652d4f5b2cee9c',
    },
    {
      path: 'ch02/page1.png',
      sha256: 'd02399626f2b60a2b5294a7684507c472c84f4411d5b00bc181079f067578677',
    },
  ],
};

/** One page that needs the password "kanso". */
export const ENCRYPTED_7Z = decode(
  'N3q8ryccAAQkU4KcsAAAAAAAAABWAAAAAAAAAL4ei8ns1h8PSt2E99keqh4dawBrg2gLXpBgtM0blveUNW8G3C3zyPqQ',
  'nNTZBhzSKeZyZNntVWUjUKPPx/dwctmiYh32a+xQLOvJm46BB0rdu9h+pvLMpU0X9S45kyKMc+xOzVIJGJHRUfuqT321',
  'G+AdJHJanQ/xPY6tI715G3NeH/T1thOzdXOoNBG7FrPqcX4Nxr8KN7b38rllWScoEFzuAkndLIRRG2QVR+3VoDSMWqkI',
  '7gEEBgABCYCwAAcLAQACJAbxBwESUw/iEPwMjkGGlDcg/YhAAUiAISEBAAEADIClgKEACAoBxXY8wgAABQERFQBjAG8A',
  'dgBlAHIALgBwAG4AZwAAAAAA',
);

/** The same, and even the names need the password. */
export const ENCRYPTED_NAMES_7Z = decode(
  'N3q8ryccAASg4NW/EAEAAAAAAAAvAAAAAAAAAH0Ias1QbZyNmZMSpLDD8eexxuVSzpJoQD8guoA8zFhKW6zKxUj7pT6j',
  'gi/zrd04QxLznu8mZ/31+390mHcm0JuyfLdxMH/HCkYrt9DRCIHmMzDx3k1vS89arfC09YaJzJiM7S66FJ5eGmyPTTQh',
  'SS6kIJRqIHluQkEH5PKR9YULaP9P8q92bUyQbt+oeAZA+ZIsuV9X/0NQ91xKfn7zH9/saNjrpZft7v9Awx4lNwZUPzxS',
  'GzP9U2xPsrEqAia2aBSNMvsN/i/2aw4rvfJWFlwDcwV2GH4YuWV6pTEv5JiRte1OQMwUkytX8c7NjFVQV72YVv+ACjQ1',
  '22v5xkhaRWTLA4U59AR1sIE7FX5igX92DEhZ0xcGgLABCWAABwsBAAEkBvEHARJTD/fefoql279xjRMELkMbN+sMVgoB',
  'gyiWEwAA',
);
