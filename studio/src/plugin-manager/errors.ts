export type InstallErrorKind =
  | 'network' // sem internet ou GitHub fora do ar
  | 'token-required' // GitHub exige token (repositório privado)
  | 'not-found' // plugin ou versão que não existe, ou foi revogada
  | 'integrity' // o pacote não é o que o catálogo ou o lock prometem (B002)
  | 'bad-package' // não é um .vnplugin válido
  | 'invalid' // pedido que não faz sentido (já instalado, nome inválido...)
  | 'conflict'; // dependências sem versão em comum

/** Falha de instalação com a mensagem já em linguagem simples, pronta para mostrar ao autor. */
export class PluginInstallError extends Error {
  constructor(
    readonly kind: InstallErrorKind,
    message: string,
    readonly plugin?: string,
  ) {
    super(message);
    this.name = 'PluginInstallError';
  }
}

export const TOKEN_HELP = (repo: string): string =>
  `O GitHub não deu acesso a ${repo}. Se o repositório é privado, crie um token só de leitura (GitHub → Settings → Developer settings → Fine-grained tokens, permissão "Contents: Read") e guarde-o no chaveiro do sistema, com serviço "vnstudio" e conta "github".`;
