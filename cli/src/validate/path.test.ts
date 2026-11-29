import nodePath from 'node:path';
import { describe, expect, it } from 'vitest';
import { memoryBackend } from './memory-backend.js';
import path from './path.js';

describe('path sem Node', () => {
  const cases: [string[], string][] = [
    [['/a/b', '../c', 'd.json'], '/a/c/d.json'],
    [['a', '', 'b'], 'a/b'],
    [['/a//b/./c'], '/a/b/c'],
  ];
  it.each(cases)('join(%j) = %s, igual ao node:path', (parts, expected) => {
    expect(path.join(...parts)).toBe(expected);
    expect(path.join(...parts)).toBe(nodePath.posix.join(...parts));
  });

  it('resolve, dirname, basename e relative como o posix', () => {
    expect(path.resolve('/a/b', '../x')).toBe(nodePath.posix.resolve('/a/b', '../x'));
    expect(path.resolve('/a/b', '/z', 'q')).toBe('/z/q');
    expect(path.dirname('/a/b/c.json')).toBe('/a/b');
    expect(path.dirname('c.json')).toBe('.');
    expect(path.basename('/a/b/c.json')).toBe('c.json');
    expect(path.relative('/root', '/root/scenes/ch01/x.json')).toBe('scenes/ch01/x.json');
    expect(path.relative('/root/a', '/root/b/c')).toBe(nodePath.posix.relative('/root/a', '/root/b/c'));
  });

  it('aceita raiz do Windows e barras invertidas', () => {
    expect(path.join('C:\\Users\\x', 'scenes', 'a.json')).toBe('C:/Users/x/scenes/a.json');
    expect(path.resolve('C:\\Users\\x', '..', 'y')).toBe('C:/Users/y');
    expect(path.relative('C:/p', 'C:/p/ui/title.json')).toBe('ui/title.json');
  });
});

describe('memoryBackend', () => {
  const fs = memoryBackend(new Map([['/p/scenes/a/x.json', '{}'], ['/p/project.json', '1']]));
  it('deduz as pastas dos caminhos', () => {
    expect(fs.stat('/p')).toBe('dir');
    expect(fs.stat('/p/scenes/a')).toBe('dir');
    expect(fs.stat('/p/project.json')).toBe('file');
    expect(fs.stat('/p/nada')).toBeNull();
    expect(fs.readdir('/p').sort()).toEqual(['project.json', 'scenes']);
    expect(fs.readdir('/p/nada')).toEqual([]);
  });
  it('arquivo ausente lança ENOENT', () => {
    expect(() => fs.readFile('/p/x')).toThrowError(expect.objectContaining({ code: 'ENOENT' }));
  });
});
