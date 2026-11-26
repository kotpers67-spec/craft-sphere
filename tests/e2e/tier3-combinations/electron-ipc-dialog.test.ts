import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerIpcHandlers, handleSelectFolderDialogResult } from '../../../packages/electron/src/ipc-handlers.js';

describe('Tier 3: Electron IPC Folder Dialog (CS-E2E-T3-03)', () => {
  it('CS-E2E-T3-03: Обработка IPC-диалогов Electron (Выбор vs Отмена)', async () => {
    const handlers = new Map<string, Function>();
    const mockIpc = {
      handle: (channel: string, listener: Function) => {
        handlers.set(channel, listener);
      },
    };

    let dialogReturnVal = { canceled: true, filePaths: [] as string[] };
    const mockDialog = {
      showOpenDialog: async (_win: any, _opts: any) => dialogReturnVal,
    };

    const mockWin = {} as any;
    registerIpcHandlers(() => mockWin, mockIpc as any, mockDialog as any);

    const selectFolderHandler = handlers.get('dialog:select-folder');
    const pickFolderHandler = handlers.get('dialog:pick-folder');
    assert.ok(selectFolderHandler, 'Обработчик dialog:select-folder обязан быть зарегистрирован');
    assert.ok(pickFolderHandler, 'Обработчик dialog:pick-folder обязан быть зарегистрирован');

    // 1. Сценарий отмены пользователем
    dialogReturnVal = { canceled: true, filePaths: [] };
    const cancelIpcResult = await selectFolderHandler({}, 'Выберите папку');
    const cancelSelectedPath = handleSelectFolderDialogResult(cancelIpcResult);
    assert.strictEqual(cancelSelectedPath, null, 'При отмене пользователя метод обязан возвращать null');

    let currentUiPath = 'F:\\Projects\\craft-sphere\\server';
    if (cancelSelectedPath !== null) {
      currentUiPath = cancelSelectedPath;
    }
    assert.strictEqual(
      currentUiPath,
      'F:\\Projects\\craft-sphere\\server',
      'Текущее значение поля ввода UI не должно сбрасываться при отмене диалога'
    );

    // 2. Сценарий успешного выбора директории
    const validPath = 'F:\\MinecraftServers\\PaperSurvival';
    dialogReturnVal = { canceled: false, filePaths: [validPath] };
    const selectIpcResult = await selectFolderHandler({}, 'Выберите папку');
    const selectSelectedPath = handleSelectFolderDialogResult(selectIpcResult);
    assert.strictEqual(selectSelectedPath, validPath, 'При выборе должен возвращаться полный нормализованный путь');

    if (selectSelectedPath !== null) {
      currentUiPath = selectSelectedPath;
    }
    assert.strictEqual(currentUiPath, validPath, 'Поле ввода UI должно обновиться выбранным путем');

    // 3. Проверка прямого хэндлера pick-folder
    const pickResult = await pickFolderHandler({}, 'Выберите папку');
    assert.strictEqual(pickResult, validPath, 'dialog:pick-folder обязан возвращать путь первого выбранного каталога');
  });
});
