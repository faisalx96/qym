import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeToggle } from '../ThemeToggle';

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  delete (document as { startViewTransition?: unknown }).startViewTransition;
});

describe('ThemeToggle', () => {
  it('is a "Light theme" switch that turns the light palette on and off', () => {
    render(<ThemeToggle />);
    const sw = screen.getByRole('switch', { name: 'Light theme' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    act(() => fireEvent.click(sw));
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(localStorage.getItem('qym:theme')).toBe('light');
    act(() => fireEvent.click(sw));
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  });

  it('runs the switch inside a view transition when the browser has one', () => {
    const start = vi.fn((update: () => void) => {
      update();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    });
    (document as { startViewTransition?: unknown }).startViewTransition = start;
    document.documentElement.animate = vi.fn() as unknown as typeof document.documentElement.animate;
    render(<ThemeToggle />);
    act(() => fireEvent.click(screen.getByRole('switch', { name: 'Light theme' })));
    expect(start).toHaveBeenCalledOnce();
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
  });
});
