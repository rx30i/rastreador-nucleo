import type { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { EventEmitter } from 'node:events';
import { ErroRoteamentoRabbitMq, SalvarMsgRepository } from './salvar-msg.repository';

const mensagem = { pattern: 'MENSAGEM', data: { imei: '123456' } };

type ConfigurarCanal = (canal: EventEmitter) => Promise<void>;

interface Cenario {
  repositorio: SalvarMsgRepository;
  publish: jest.MockedFunction<AmqpConnection['publish']>;
  devolver: (messageId?: string) => void;
  reconectar: () => Promise<void>;
  ouvintes: () => number;
}

function preparar(): Cenario {
  let canal = new EventEmitter();
  const configuracoes = new Set<ConfigurarCanal>();
  const managedChannel = {
    addSetup: (configurar: ConfigurarCanal): Promise<void> => {
      configuracoes.add(configurar);
      return configurar(canal);
    },
    removeSetup: (configurar: ConfigurarCanal, remover: ConfigurarCanal): Promise<void> => {
      configuracoes.delete(configurar);
      return remover(canal);
    },
  };
  const publish = jest
    .fn<ReturnType<AmqpConnection['publish']>, Parameters<AmqpConnection['publish']>>()
    .mockResolvedValue(true);
  const repositorio = new SalvarMsgRepository({ managedChannel, publish } as unknown as AmqpConnection);

  return {
    repositorio,
    publish,
    devolver: (messageId?: string): void => {
      canal.emit('return', { properties: { messageId } });
    },
    reconectar: async (): Promise<void> => {
      canal = new EventEmitter();
      for (const configurar of configuracoes) {
        await configurar(canal);
      }
    },
    ouvintes: (): number => canal.listenerCount('return'),
  };
}

describe('SalvarMsgRepository', () => {
  it('aceita a confirmação mesmo quando o canal sinaliza controle de fluxo', async () => {
    const { repositorio, publish } = preparar();
    publish.mockResolvedValueOnce(false);
    await expect(repositorio.salvarComConfirmacaoRoteamento(mensagem)).resolves.toBeUndefined();
    expect(publish).toHaveBeenCalledWith(
      'amq.direct',
      'rastreador.mensagem',
      Buffer.from(JSON.stringify(mensagem)),
      { mandatory: true, messageId: expect.any(String) },
    );
  });

  it('correlaciona devoluções concorrentes e mantém um único ouvinte após reconectar', async () => {
    const { repositorio, publish, devolver, reconectar, ouvintes } = preparar();
    publish
      .mockImplementationOnce(() => Promise.resolve(true))
      .mockImplementation((_exchange, _chave, _conteudo, opcoes) => {
        devolver(opcoes?.messageId);
        return Promise.resolve(true);
      });
    const enviar = (): Promise<void> => repositorio.salvarComConfirmacaoRoteamento(mensagem);
    const [primeira, segunda] = await Promise.allSettled([enviar(), enviar()]);
    expect(primeira.status).toBe('fulfilled');
    expect(segunda).toMatchObject({
      status: 'rejected',
      reason: {
        codigo    : 'NO_ROUTE',
        exchange  : 'amq.direct',
        routingKey: 'rastreador.mensagem',
      },
    });
    expect(publish.mock.calls[0][3]?.messageId).not.toBe(publish.mock.calls[1][3]?.messageId);
    expect(ouvintes()).toBe(1);
    await reconectar();
    await expect(enviar()).rejects.toBeInstanceOf(ErroRoteamentoRabbitMq);
    expect(ouvintes()).toBe(1);
    await repositorio.onModuleDestroy();
    expect(ouvintes()).toBe(0);
    await reconectar();
    expect(ouvintes()).toBe(0);
  });

  it('propaga falhas do canal e permite a próxima tentativa', async () => {
    const { repositorio, publish } = preparar();
    const falha = new Error('Canal fechado');
    publish.mockRejectedValueOnce(falha);
    await expect(repositorio.salvarComConfirmacaoRoteamento(mensagem)).rejects.toBe(falha);
    await expect(repositorio.salvarComConfirmacaoRoteamento(mensagem)).resolves.toBeUndefined();
  });

  it('limpa a correlação ao encerrar com uma publicação ainda sem confirmação', async () => {
    const { repositorio, publish, ouvintes } = preparar();
    let confirmar!: (resultado: boolean) => void;
    const iniciado = new Promise<void>((avisar) => {
      publish.mockImplementationOnce(
        () =>
          new Promise<boolean>((resolver) => {
            confirmar = resolver;
            avisar();
          }),
      );
    });
    const envio = repositorio.salvarComConfirmacaoRoteamento(mensagem);
    await iniciado;
    await repositorio.onModuleDestroy();
    expect(ouvintes()).toBe(0);
    confirmar(true);
    await expect(envio).rejects.toThrow('Publicador encerrado');
  });

  it('preserva os contratos de publicação anteriores', async () => {
    const { repositorio, publish, ouvintes } = preparar();
    publish.mockResolvedValueOnce(false);
    await expect(repositorio.salvar(mensagem)).resolves.toBe(false);
    await expect(repositorio.salvarDesconhecida('bruta')).resolves.toBe(true);
    expect(publish.mock.calls).toEqual([
      ['amq.direct', 'rastreador.mensagem', Buffer.from(JSON.stringify(mensagem))],
      ['amq.direct', 'rastreador.erro', Buffer.from('bruta')],
    ]);
    expect(ouvintes()).toBe(0);
  });
});
