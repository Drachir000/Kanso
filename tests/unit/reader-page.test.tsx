// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOwnSelectionMenu, useSteadyHeight } from '@/components/reader/use-reader-page';

const setSelectionToolbar = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@/services/system-service', () => ({ setSelectionToolbar }));

function resize(width: number, height: number): void {
  Object.assign(window, { innerWidth: width, innerHeight: height });
  window.dispatchEvent(new Event('resize'));
}

describe('the height of the pages', () => {
  function Pages() {
    const pages = useRef<HTMLDivElement>(null);
    useSteadyHeight(pages);
    return (
      <>
        <div ref={pages} data-testid="pages" />
        <textarea />
        <input type="range" />
      </>
    );
  }
  const height = () => screen.getByTestId('pages').style.height;

  beforeEach(() => {
    vi.useFakeTimers();
    resize(400, 900);
    render(<Pages />);
  });
  afterEach(() => vi.useRealTimers());

  it('stays the same while the keyboard is open, until it has slid away', () => {
    screen.getByRole('textbox').focus();
    resize(400, 700);
    resize(400, 560);
    expect(height()).toBe('900px');
    act(() => screen.getByRole('textbox').blur());
    resize(400, 700);
    expect(height()).toBe('900px');
    resize(400, 900);
    expect(height()).toBe('');
  });

  it('follows the window in all other cases', () => {
    resize(400, 600);
    expect(height()).toBe('');
    screen.getByRole('slider').focus();
    resize(400, 500);
    expect(height()).toBe('');
    // Turning the phone.
    screen.getByRole('textbox').focus();
    resize(900, 300);
    expect(height()).toBe('');
  });

  it('is given up if the window stays small after typing', () => {
    screen.getByRole('textbox').focus();
    resize(400, 560);
    expect(height()).toBe('900px');
    screen.getByRole('textbox').blur();
    vi.advanceTimersByTime(1000);
    expect(height()).toBe('');
    // This is the new normal height.
    screen.getByRole('textbox').focus();
    resize(400, 300);
    expect(height()).toBe('560px');
  });
});

describe('the menu of Android for selected text', () => {
  function Reader() {
    useOwnSelectionMenu();
    return (
      <>
        <textarea />
        <button type="button">Copy</button>
      </>
    );
  }

  it('is only there for text fields, and comes back when the book is closed', () => {
    const { unmount } = render(<Reader />);
    expect(setSelectionToolbar).toHaveBeenLastCalledWith(false);
    screen.getByRole('textbox').focus();
    expect(setSelectionToolbar).toHaveBeenLastCalledWith(true);
    screen.getByRole('button').focus();
    expect(setSelectionToolbar).toHaveBeenLastCalledWith(false);
    unmount();
    expect(setSelectionToolbar).toHaveBeenLastCalledWith(true);
  });
});
