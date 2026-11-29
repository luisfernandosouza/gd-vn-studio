/** Espelho de `runtime_args` (`src-tauri/src/preview_window.rs`): os argumentos que o Studio passa ao Godot (PP §1.2). */
export function runtimeArgs(pck: string, root: string, port: number, token: string, keepSaves: boolean, debugPort?: number): string[] {
  const args = ['--main-pack', pck];
  if (debugPort !== undefined) args.push('--remote-debug', `tcp://127.0.0.1:${debugPort}`);
  args.push('--', '--vn-preview-port', String(port), '--vn-preview-token', token);
  if (keepSaves) args.push('--vn-user-dir', `${root}/.vnstudio/preview/user`);
  return args;
}
