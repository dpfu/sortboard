/** @vitest-environment jsdom */
import { setupAppTests, getActiveBoard } from './testFixtures/app';
import { seedTestProject } from './testFixtures/project';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('framer-motion');

describe('App project creation', () => {
  setupAppTests({ seed: false });
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Demo project must not fetch media'));
  });

  it('creates and selects a new project from setup controls', async () => {
    const { default: App } = await import('./App');
    render(<App />);

    const welcome = await screen.findByRole('dialog', { name: 'Welcome to SortBoard' }, { timeout: 5000 });
    const persist = await import('./persist');
    expect(await persist.persistListProjects()).toHaveLength(0);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    await userEvent.click(within(welcome).getByRole('button', { name: /Start with a blank project/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Project menu' }).getAttribute('title')).toBe('Project 1'));
    expect(await persist.persistListProjects()).toHaveLength(1);
    const first = await getActiveBoard();
    expect(first.cards).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Project menu' }));
    const select = screen.getByLabelText('Select project') as HTMLSelectElement;
    await waitFor(() => {
      expect(Array.from(select.options).map((o) => o.textContent)).toContain('Project 1');
    });

    await userEvent.click(screen.getByRole('button', { name: 'New' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Project menu' }).getAttribute('title')).toBe('Project 2'));

    expect((screen.getByRole('button', { name: 'Start sorting' }) as HTMLButtonElement).disabled).toBe(true);
    expect(await screen.findByText('Add at least one card to begin.')).toBeTruthy();
    expect(screen.getByText('Your board is empty')).toBeTruthy();
    expect(screen.getByText('Drop images or videos here, or choose Text card in the sidebar.')).toBeTruthy();

    // Choosing a blank project never loads the optional demo library.
    expect(globalThis.fetch).not.toHaveBeenCalled();
    const second = await getActiveBoard();
    expect(second.id).not.toBe(first.id);
    expect(second.cards).toHaveLength(0);
    expect((await persist.persistListProjects()).map(p => p.id).sort()).toEqual([first.id, second.id].sort());
  }, 10000);

  it('keeps new project names distinct after another project is deleted', async () => {
    const { default: App } = await import('./App');
    render(<App />);
    await userEvent.click(await screen.findByRole('button', {name: /Start with a blank/}));
    const menu = async (name: string) => {
      await waitFor(() => {
        const trigger = screen.getByRole('button', {name: 'Project menu'}) as HTMLButtonElement;
        expect(trigger.title).toBe(name);
        expect(trigger.disabled).toBe(false);
      });
      await userEvent.click(screen.getByRole('button', {name: 'Project menu'}));
    };
    await menu('Project 1');
    await userEvent.click(screen.getByRole('button', { name: 'New' }));
    await menu('Project 2');
    await userEvent.selectOptions(screen.getByLabelText('Select project'), screen.getByRole('option', {name:'Project 1'}));
    await menu('Project 1');
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await menu('Project 2');
    await userEvent.click(screen.getByRole('button', { name: 'New' }));
    await menu('Project 3');
    expect(screen.getAllByRole('option').map(option => option.textContent).sort()).toEqual(['Project 2', 'Project 3']);
  }, 15000);

  it('returns to the welcome choices when the optional demo library fails', async () => {
    const { default: App } = await import('./App');
    render(<App />);
    const welcome = await screen.findByRole('dialog', { name: 'Welcome to SortBoard' }, { timeout: 5000 });
    await userEvent.click(within(welcome).getByRole('button', { name: /Start with a demo project/ }));
    const demos = await screen.findByRole('dialog', { name: 'Demo projects' }, { timeout: 5000 });
    expect((await within(demos).findByRole('alert')).textContent).toContain('Check your connection and try again.');
    await userEvent.click(within(demos).getByRole('button', { name: 'Back to welcome' }));
    await screen.findByRole('dialog', { name: 'Welcome to SortBoard' });
    const persist = await import('./persist');
    expect(await persist.persistListProjects()).toHaveLength(0);
  }, 10000);

  it('preserves an existing old demo project and its edited cards without showing welcome', async () => {
    await seedTestProject();
    const persist = await import('./persist');
    const project = (await persist.persistListProjects())[0];
    await persist.persistPutProject({ ...project, name: 'Demo Project' });
    const board = (await persist.persistGetBoard(project.id))!;
    board.cards[0].meta.name = 'My edited image';
    await persist.persistPutBoard(board);
    const { default: App } = await import('./App');
    const view = render(<App />);
    await waitFor(() => expect(view.container.querySelectorAll('.card')).toHaveLength(24), { timeout: 5000 });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Project menu' }).getAttribute('title')).toBe('Demo Project');
    expect(screen.getByRole('button', { name: 'Demo projects' })).toBeTruthy();
    expect((await persist.persistGetBoard(project.id))!.cards[0].meta.name).toBe('My edited image');
    expect(await persist.persistListProjects()).toHaveLength(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  }, 10000);

});
