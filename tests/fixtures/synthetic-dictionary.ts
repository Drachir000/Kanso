import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseJmdict,
  parseKanjidic,
  parseTsv,
  versionOf,
  writePack,
  type PackEntry,
  type PackKanji,
  type PackMeta,
} from '../../scripts/build-dict-db.ts';

/*
 * Dictionaries with a handful of words, in the formats of JMdict and KANJIDIC2. The definitions were
 * written for these tests. The packs are built when a test needs them, never committed.
 */

export const JMDICT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE JMdict [
<!ELEMENT JMdict (entry*)>
<!ENTITY n "noun (common) (futsuumeishi)">
<!ENTITY v1 "Ichidan verb">
<!ENTITY v5k-s "Godan verb - Iku/Yuku special class">
<!ENTITY v5u "Godan verb with 'u' ending">
<!ENTITY vs "noun or participle which takes the aux. verb suru">
<!ENTITY vs-i "suru verb - included">
<!ENTITY vt "transitive verb">
<!ENTITY vi "intransitive verb">
<!ENTITY int "interjection (kandoushi)">
<!ENTITY uk "word usually written using kana alone">
<!ENTITY arch "archaic">
]>
<!-- JMdict created: 2026-01-02 -->
<JMdict>
<entry><ent_seq>1</ent_seq>
<k_ele><keb>食べる</keb><ke_pri>ichi1</ke_pri><ke_pri>nf02</ke_pri></k_ele>
<k_ele><keb>喰べる</keb></k_ele>
<r_ele><reb>たべる</reb><re_pri>ichi1</re_pri><re_pri>nf02</re_pri></r_ele>
<sense><pos>&v1;</pos><pos>&vt;</pos><gloss>to eat</gloss></sense>
<sense><gloss>to live on (e.g. a salary)</gloss><gloss>to live off</gloss></sense>
</entry>
<entry><ent_seq>2</ent_seq>
<k_ele><keb>行く</keb><ke_pri>nf01</ke_pri></k_ele>
<r_ele><reb>いく</reb><re_pri>nf01</re_pri></r_ele>
<r_ele><reb>ゆく</reb></r_ele>
<sense><pos>&v5k-s;</pos><pos>&vi;</pos><gloss>to go</gloss></sense>
<sense><stagr>いく</stagr><gloss>to do in a particular way</gloss></sense>
</entry>
<entry><ent_seq>3</ent_seq>
<k_ele><keb>行う</keb><ke_pri>nf01</ke_pri></k_ele>
<k_ele><keb>行なう</keb></k_ele>
<r_ele><reb>おこなう</reb><re_pri>nf01</re_pri></r_ele>
<sense><pos>&v5u;</pos><pos>&vt;</pos><gloss>to perform</gloss><gloss>to carry out</gloss></sense>
</entry>
<entry><ent_seq>4</ent_seq>
<k_ele><keb>転生</keb></k_ele>
<r_ele><reb>てんせい</reb></r_ele>
<r_ele><reb>てんしょう</reb></r_ele>
<sense><pos>&n;</pos><pos>&vs;</pos><gloss>reincarnation</gloss></sense>
</entry>
<entry><ent_seq>5</ent_seq>
<k_ele><keb>勉強</keb><ke_pri>ichi1</ke_pri></k_ele>
<r_ele><reb>べんきょう</reb><re_pri>ichi1</re_pri></r_ele>
<sense><pos>&n;</pos><pos>&vs;</pos><gloss>study</gloss></sense>
<sense><gloss>discount &amp; price reduction</gloss></sense>
</entry>
<entry><ent_seq>6</ent_seq>
<k_ele><keb>為る</keb></k_ele>
<r_ele><reb>する</reb><re_pri>ichi1</re_pri></r_ele>
<sense><pos>&vs-i;</pos><misc>&uk;</misc><gloss>to do</gloss></sense>
</entry>
<entry><ent_seq>7</ent_seq>
<k_ele><keb>刷る</keb><ke_pri>news1</ke_pri></k_ele>
<r_ele><reb>する</reb><re_pri>news1</re_pri></r_ele>
<sense><pos>&vt;</pos><gloss>to print</gloss></sense>
</entry>
<entry><ent_seq>8</ent_seq>
<r_ele><reb>もしもし</reb><re_pri>spec1</re_pri></r_ele>
<sense><pos>&int;</pos><gloss>hello (on the phone)</gloss></sense>
</entry>
<entry><ent_seq>9</ent_seq>
<k_ele><keb>何処</keb></k_ele>
<k_ele><keb>何所</keb></k_ele>
<r_ele><reb>どこ</reb><re_restr>何処</re_restr></r_ele>
<r_ele><reb>いずこ</reb></r_ele>
<r_ele><reb>ドコ</reb><re_nokanji/></r_ele>
<sense><stagk>何処</stagk><pos>&n;</pos><gloss>where</gloss></sense>
<sense><pos>&n;</pos><misc>&arch;</misc><gloss>which place</gloss></sense>
<sense><pos>&n;</pos><gloss xml:lang="ger">wo</gloss></sense>
</entry>
</JMdict>
`;

export const KANJIDIC_XML = `<?xml version="1.0" encoding="UTF-8"?>
<kanjidic2>
<header><date_of_creation>2026-01-03</date_of_creation></header>
<character><literal>食</literal>
<misc><grade>2</grade><stroke_count>9</stroke_count><stroke_count>8</stroke_count><jlpt>4</jlpt></misc>
<reading_meaning><rmgroup>
<reading r_type="pinyin">shi2</reading>
<reading r_type="ja_on">ショク</reading><reading r_type="ja_on">ジキ</reading>
<reading r_type="ja_kun">く.う</reading><reading r_type="ja_kun">た.べる</reading>
<meaning>eat</meaning><meaning>food</meaning><meaning m_lang="fr">manger</meaning>
</rmgroup><nanori>ぐい</nanori></reading_meaning>
</character>
<character><literal>行</literal>
<misc><grade>2</grade><stroke_count>6</stroke_count><jlpt>4</jlpt></misc>
<reading_meaning><rmgroup>
<reading r_type="ja_on">コウ</reading><reading r_type="ja_on">ギョウ</reading>
<reading r_type="ja_kun">い.く</reading><reading r_type="ja_kun">おこな.う</reading>
<meaning>going</meaning><meaning>carry out</meaning>
</rmgroup></reading_meaning>
</character>
<character><literal>転</literal>
<misc><grade>3</grade><stroke_count>11</stroke_count><jlpt>3</jlpt></misc>
<reading_meaning><rmgroup>
<reading r_type="ja_on">テン</reading><reading r_type="ja_kun">ころ.がる</reading>
<meaning>revolve</meaning>
</rmgroup></reading_meaning>
</character>
<character><literal>生</literal>
<misc><grade>1</grade><stroke_count>5</stroke_count><jlpt>4</jlpt></misc>
<reading_meaning><rmgroup>
<reading r_type="ja_on">セイ</reading><reading r_type="ja_kun">い.きる</reading>
<meaning>life</meaning>
</rmgroup></reading_meaning>
</character>
<character><literal>丂</literal><misc><stroke_count>2</stroke_count></misc></character>
</kanjidic2>
`;

export const ENGLISH_TSV = [
  '# headword, reading, part of speech, meanings, rank',
  'harbour\tˈhɑːbə\tnoun\ta place where ships are safe|a place to hide\t900',
  'lighthouse\tˈlaɪthaʊs\tnoun\ta tower with a light that guides ships\t5000',
  'Quiet\t\tadjective\tmaking little noise',
  'rain\twater that falls from clouds',
  '',
].join('\n');

export const JMDICT_META: PackMeta = {
  id: 'jmdict-test',
  name: 'Japanese Test',
  language: 'ja',
  version: versionOf(JMDICT_XML),
  attribution: 'Written for tests',
};
export const ENGLISH_META: PackMeta = {
  id: 'en-test',
  name: 'English Test',
  language: 'en',
  version: '',
  attribution: '',
};

/** The content of a pack, as its file would be. */
export async function buildPack(
  meta: PackMeta,
  entries: Iterable<PackEntry> | AsyncIterable<PackEntry>,
  kanji: Iterable<PackKanji> = [],
): Promise<Uint8Array> {
  const folder = await mkdtemp(join(tmpdir(), 'kanso-pack-'));
  try {
    const path = join(folder, 'pack.db');
    await writePack(path, meta, entries, kanji);
    return new Uint8Array(await readFile(path));
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** `dict_jmdict-test.db` */
export const buildJapanesePack = (meta: Partial<PackMeta> = {}): Promise<Uint8Array> =>
  buildPack({ ...JMDICT_META, ...meta }, parseJmdict(JMDICT_XML), parseKanjidic(KANJIDIC_XML));

/** `dict_en-test.db` */
export const buildEnglishPack = (meta: Partial<PackMeta> = {}): Promise<Uint8Array> =>
  buildPack({ ...ENGLISH_META, ...meta }, parseTsv(ENGLISH_TSV.split('\n')));
