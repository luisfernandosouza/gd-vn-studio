import { describe, expect, it } from 'vitest';
import { assetIdFor, isLicenseFileName, proposeType, validateCredit, validateStage, emptyCredit } from './model';
import { useI18n } from '../i18n';

useI18n.setState({ locale: 'pt-BR' });

describe('model do Asset Manager (M6-09)', () => {
  it('propõe o tipo pela pasta e pela extensão e marca a ambiguidade', () => {
    expect(proposeType('backgrounds/Beach.png')).toEqual({ type: 'background', ambiguous: false });
    expect(proposeType('Characters/alice/happy.webp')).toEqual({ type: 'sprite', ambiguous: false });
    expect(proposeType('solta.png')).toEqual({ type: 'image', ambiguous: true });
    expect(proposeType('bgm/tema.ogg')).toEqual({ type: 'audio_music', ambiguous: false });
    expect(proposeType('Nunito.ttf')).toEqual({ type: 'font', ambiguous: false });
    expect(proposeType('cena.gif')).toHaveProperty('refused');
  });
  it('gera ids legíveis e únicos', () => {
    expect(assetIdFor('background', 'Train_beach.png', [])).toBe('bg/train_beach');
    expect(assetIdFor('background', 'Train_beach.png', ['bg/train_beach'])).toBe('bg/train_beach_2');
    expect(assetIdFor('image', 'Ícone Ação.png', [])).toBe('img/icone_acao');
  });
  it('reconhece arquivos de licença', () => {
    for (const n of ['ReadMe.txt', 'LICENSE', 'OFL.txt', 'CREDITS.md']) expect(isLicenseFileName(n)).toBe(true);
    expect(isLicenseFileName('readme.png')).toBe(false);
  });
  it('valida crédito e palco', () => {
    expect(validateCredit(emptyCredit())).toHaveLength(1);
    expect(validateCredit({ ...emptyCredit(), author: 'A', url: 'ftp://x' })).toHaveLength(1);
    expect(validateStage([0.5, 1], 1)).toEqual([]);
    expect(validateStage([1.2, 1], 11)).toHaveLength(2);
  });
});
