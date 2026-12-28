import { gzipSync } from 'node:zlib';
import { JMDICT_XML, KANJIDIC_XML } from './synthetic-dictionary';
import { createTar } from './tar';
import { createZip } from './zip';

/*
 * What the dictionaries that Kanso installs by itself look like when they are downloaded, with a
 * handful of words. The structure is that of the real files, the definitions were written for tests.
 */

const WORDNET_FILES = {
  'src/yaml/entries-0.json': {},
  'src/yaml/entries-c.json': {
    child: { n: { form: ['children'], sense: [{ id: 'child%1', synset: '00000001-n' }] } },
  },
  'src/yaml/entries-g.json': {
    go: { v: { form: ['went', 'gone'], sense: [{ id: 'go%2', synset: '00000002-v' }] } },
  },
  'src/yaml/entries-h.json': {
    harbour: {
      n: {
        pronunciation: [{ value: 'ˈhɑːbə', variety: 'GB' }, { value: 'ˈhɑɹbɚ' }],
        sense: [
          { id: 'harbour%1', synset: '00000003-n' },
          { id: 'harbour%2', synset: '00000004-n' },
        ],
      },
      v: { sense: [{ id: 'harbour%3', synset: '00000005-v' }] },
    },
  },
  'src/yaml/entries-l.json': {
    leave: { v: { form: ['left'], sense: [{ id: 'leave%2', synset: '00000006-v' }] } },
    left: {
      a: { sense: [{ id: 'left%3', synset: '00000007-a' }] },
      'n-1': { sense: [{ id: 'left%1', synset: '00000008-n' }] },
    },
    lighthouse: { n: { sense: [{ id: 'lighthouse%1', synset: '00000009-n' }] } },
  },
  'src/yaml/entries-t.json': {
    tall: { a: { sense: [{ id: 'tall%3', synset: '00000010-s' }] } },
    // Its meaning is missing.
    toast: { n: { sense: [{ id: 'toast%1', synset: '99999999-n' }] } },
  },
  'src/yaml/entries-w.json': {
    walk: { v: { sense: [{ id: 'walk%2', synset: '00000011-v' }] } },
  },
  'src/yaml/frames.json': { via: 'Somebody ----s something' },
  'src/yaml/noun.all.json': {
    '00000001-n': { definition: ['a young person'], members: ['child'], partOfSpeech: 'n' },
    '00000003-n': { definition: ['a place where ships are safe'], members: ['harbour'] },
    '00000004-n': { definition: ['any place of comfort'], members: ['harbour'] },
    '00000008-n': { definition: ['the side that faces west'], members: ['left'] },
    '00000009-n': { definition: ['a tower with a light that guides ships'], members: [] },
  },
  'src/yaml/verb.all.json': {
    '00000002-v': { definition: ['move from one place to another'], members: ['go'] },
    '00000005-v': { definition: ['keep in one’s mind'], members: ['harbour'] },
    '00000006-v': { definition: ['go away from a place'], members: ['leave'] },
    '00000011-v': { definition: ['use one’s feet'], members: ['walk'] },
  },
  'src/yaml/adj.all.json': {
    '00000007-a': { definition: ['on the side that faces west'], members: ['left'] },
    '00000010-s': { definition: ['great in height'], members: ['tall'] },
  },
} satisfies Record<string, unknown>;

/** The JSON of one file, by its name without the folder. */
export const wordnetFile = (name: string): unknown =>
  new Map<string, unknown>(Object.entries(WORDNET_FILES)).get(`src/yaml/${name}`);

/** `english-wordnet-2026-json.zip`, where the words come before their meanings. */
export const buildWordnetZip = (): Uint8Array =>
  createZip(
    Object.entries(WORDNET_FILES).map(([name, content]) => ({
      name,
      data: JSON.stringify(content),
    })),
  );

const packed = (xml: string) => new Uint8Array(gzipSync(xml));

/** `JMdict_e.gz` and `kanjidic2.xml.gz` */
export const buildJmdictFiles = (): Uint8Array[] => [packed(JMDICT_XML), packed(KANJIDIC_XML)];

export const FREEDICT_XML = `<?xml version="1.0" encoding="UTF-8" ?>
<!DOCTYPE TEI SYSTEM "freedict-P5.dtd">
<TEI xmlns="http://www.tei-c.org/ns/1.0" version="5.0">
  <teiHeader xml:lang="en">
    <fileDesc>
      <titleStmt><title>German - English Test dictionary</title></titleStmt>
      <editionStmt><edition>0.1</edition></editionStmt>
      <publicationStmt>
        <availability status="free">
          <p>Copyright (C) Test Author &lt;nobody.example.org&gt;
            2026</p>
          <p>Available under the terms of the <ref target="https://example.org/">Test License</ref></p>
          <p>This program is distributed WITHOUT ANY WARRANTY.</p>
        </availability>
      </publicationStmt>
    </fileDesc>
  </teiHeader>
  <text>
    <body>
      <entry xml:id="Haus.1">
        <form><orth>Haus</orth><pron>haʊs</pron></form>
        <gramGrp><gen>neut</gen><pos>n</pos><number>sg</number></gramGrp>
        <sense>
          <usg type="dom">arch.</usg>
          <cit type="trans"><quote xml:lang="en">house</quote><gramGrp><pos>v</pos></gramGrp></cit>
          <cit type="trans"><quote xml:lang="en">home</quote><note>where one lives</note></cit>
          <cit type="example">
            <quote>zu Hause</quote>
            <cit type="trans"><quote>at home</quote></cit>
          </cit>
          <xr type="syn"><ref target="#Heim.1">Heim</ref></xr>
          <note>als Gebäude</note>
        </sense>
        <sense><cit type="trans"><quote>dynasty</quote></cit></sense>
      </entry>
      <entry>
        <form><orth>Tür &amp; Tor</orth></form>
        <form type="variant"><orth>Tür
          und Tor</orth></form>
        <sense><cit type="trans"><quote>gates</quote></cit></sense>
      </entry>
      <!-- Explains the word in its own language, too. -->
      <entry>
        <form><orth>Hafen</orth></form>
        <gramGrp><pos>properNoun</pos></gramGrp>
        <sense>
          <cit type="trans"><quote>harbour</quote><quote>port</quote></cit>
          <sense><def>Ort, an dem Schiffe anlegen</def></sense>
        </sense>
      </entry>
      <entry>
        <form><orth>gehen</orth></form>
        <gramGrp><pos>x</pos></gramGrp>
        <sense n="1"><def>walk, <note type="num">2</note>go</def></sense>
        <sense n="2"><note type="def">Plural of <ref target="#x">nothing</ref></note></sense>
      </entry>
      <entry><form><orth>leer</orth></form><sense/></entry>
      <entry><sense><cit type="trans"><quote>nameless</quote></cit></sense></entry>
    </body>
  </text>
</TEI>
`;

const FREEDICT_FILES = {
  'deu-eng/COPYING': 'Test License',
  'deu-eng/deu-eng.tei': FREEDICT_XML,
  'deu-eng/freedict-P5.xml': '<entry><form><orth>wrong</orth></form></entry>',
};

/** The content of a `.src.tar.xz`, but packed with gzip. The reader does not care which one it is. */
export const buildFreedictArchive = (): Uint8Array =>
  new Uint8Array(gzipSync(createTar(FREEDICT_FILES)));

/**
 * A real `.src.tar.xz` with two Polish words. Node.js cannot write this format, so it was made once
 * with `tar` and `xz -9e`.
 */
export const POLISH_TAR_XZ = new Uint8Array(
  Buffer.from(
    [
      '/Td6WFoAAATm1rRGBMDhA4BQIQEcAAAAAAAAAGqLFBfgJ/8B2V0AOBvJyVkQl0/nz9iWEO60peqt780cWws7MQQ1/dckMi62',
      '5STFmyyGe68TUHFfRZ5aKUkAuCFgXUxMf59gJ8wL4I8jbOLODZ5J7pFFQGv5XF9CHmxmAZvmHZXuOTvn3TWoHYm0UIUr5lQe',
      'wyZyil96OKqudGSyxoknVOVNNzDnilkkBSddDNyhCkWSRHu3OhiV22SUjKHTJzKgZwmcTIsapYv0U7SYPq6NYvEKPUWMikkO',
      'DBxNHU5t8BbDujWywoVka2XEm/EooyCAiXtmpEaA6PR1F9hZ960evYNYfWRh5YYf+9BQ1z3kdY2wz2Q+YUsckSS/SEAh7SYt',
      'cBZte0dwlBzgKAzzMTUAiERGheXLx7QUzXU/IzWX4JAn006Kq+omGVCNxcAk/LRgVvr8AbCLzGaAOOpXDv6wzMZyMkHHI79h',
      'ZBx3chQu+AG6BQi2TTGhWXZGjCp+TIwkZYeKSMcTL4rBXL+kDA6FruovgcTtBP+6BGYQis0kEspHtKZf2lYJd7yum2aUtYhD',
      'XpaaW8sbURLysBBszK+GaU4zetXTJYDvTxg8AJe+UQ/lMMKNw7EX75VOZg6jhnOHUZlwtdOKq8ZM/+5iTrkTyc3+b3dIoqa0',
      'JObrinlZsgAAAAAAMu4TnjEnoOoAAf0DgFAAAEE8HKyxxGf7AgAAAAAEWVo=',
    ].join(''),
    'base64',
  ),
);
