import { describe, expect, it } from 'vitest';
import { canBeEnglish, englishBaseForms, englishPositiveForms } from '@/core/english-forms';

describe('English words in the form of a dictionary', () => {
  it.each([
    ['books', 'book'],
    ['stories', 'story'],
    ['boxes', 'box'],
    ['churches', 'church'],
    ['goes', 'go'],
    ['walked', 'walk'],
    ['stopped', 'stop'],
    ['carried', 'carry'],
    ['running', 'run'],
    ['walking', 'walk'],
    ['being', 'be'],
    // The "e" was lost.
    ['hoping', 'hope'],
    ['used', 'use'],
    ['lying', 'lie'],
    ['BOOKS', 'book'],
    ['ice creams', 'ice cream'],
    ['light-ships', 'light-ship'],
  ])('tries %s as %s first', (form, word) => {
    expect(englishBaseForms(form)[0]).toBe(word);
  });

  it('has more than one guess if the ending does not tell', () => {
    expect(englishBaseForms('houses')).toEqual(['hous', 'house']);
    expect(englishBaseForms('danced')).toEqual(['danc', 'dance']);
    expect(englishBaseForms('falling')).toEqual(['fal', 'fall']);
    expect(englishBaseForms('ties')).toEqual(['ty', 'tie']);
    expect(englishBaseForms('tied')).toEqual(['ty', 'tie']);
  });

  it.each(['class', 'bus', 'basis', 'gas', 'thing', 'red', 'bring', 'walk', 'Hafen1', '海', ''])(
    'leaves “%s” alone',
    (word) => {
      expect(englishBaseForms(word)).toEqual([]);
    },
  );

  it.each([
    ['taller', 'tall'],
    ['largest', 'large'],
    ['happiest', 'happy'],
    ['bigger', 'big'],
  ])('knows that %s comes from %s', (form, word) => {
    expect(englishPositiveForms(form)).toContain(word);
    expect(englishPositiveForms('walk')).toEqual([]);
  });

  it('does not touch books in other languages', () => {
    expect(['en', 'en-US', 'eng', '', 'und'].every(canBeEnglish)).toBe(true);
    expect(['de', 'fr-FR', 'ja', 'enm'].some(canBeEnglish)).toBe(false);
  });
});
