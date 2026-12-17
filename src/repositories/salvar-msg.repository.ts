import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Injectable as injectable, type OnModuleDestroy } from '@nestjs/common';
import { IPadraoMsgNestjs } from '../contracts';

import type { Channel, Message } from 'amqplib';
import { randomUUID } from 'node:crypto';
import { RABBITMQ_EXCHANGE_DIRETO, RABBITMQ_FILA_RASTREADOR_MENSAGEM } from '../enums';

export class ErroRoteamentoRabbitMq extends Error {
  public readonly codigo = 'NO_ROUTE';
  public readonly exchange = RABBITMQ_EXCHANGE_DIRETO;
  public readonly routingKey = RABBITMQ_FILA_RASTREADOR_MENSAGEM;

  constructor() {
    super('Nenhuma fila vinculada à chave de roteamento');
    this.name = 'ErroRoteamentoRabbitMq';
  }
}

@injectable()
export class SalvarMsgRepository implements OnModuleDestroy {
  constructor(private readonly amqpConnection: AmqpConnection) {}

  private readonly pendentes = new Map<string, { devolvida: boolean }>();
  private configuracao?: Promise<void>;
  private encerrado = false;

  private readonly receberDevolucao = (mensagem: Message): void => {
    const id: unknown = mensagem.properties.messageId;
    if (typeof id !== 'string') {
      return;
    }
    const envio = this.pendentes.get(id);
    if (envio) {
      envio.devolvida = true;
    }
  };

  private readonly observarCanal = (canal: Channel): Promise<void> => {
    canal.on('return', this.receberDevolucao);
    return Promise.resolve();
  };

  public async onModuleDestroy(): Promise<void> {
    this.encerrado = true;
    this.pendentes.clear();
    if (!this.configuracao) {
      return;
    }

    await this.configuracao;
    await this.amqpConnection.managedChannel.removeSetup(this.observarCanal, (canal: Channel): Promise<void> => {
      canal.off('return', this.receberDevolucao);
      return Promise.resolve();
    });
  }

  private verificarAtivo(): void {
    if (this.encerrado) {
      throw new Error('Publicador encerrado');
    }
  }

  public async salvarComConfirmacaoRoteamento(mensagem: IPadraoMsgNestjs): Promise<void> {
    this.verificarAtivo();
    this.configuracao ??= this.amqpConnection.managedChannel.addSetup(this.observarCanal);
    await this.configuracao;
    this.verificarAtivo();

    const messageId = randomUUID();
    const envio = { devolvida: false };
    this.pendentes.set(messageId, envio);
    try {
      // O retorno de uma mensagem sem rota precede o confirm. O booleano indica espaço no canal.
      await this.amqpConnection.publish(
        RABBITMQ_EXCHANGE_DIRETO,
        RABBITMQ_FILA_RASTREADOR_MENSAGEM,
        Buffer.from(JSON.stringify(mensagem)),
        { mandatory: true, messageId },
      );
      this.verificarAtivo();
      if (envio.devolvida) {
        throw new ErroRoteamentoRabbitMq();
      }
    } finally {
      this.pendentes.delete(messageId);
    }
  }

  /**
   * @param  {IPadraoMsgNestjs} mensagem
   * @return {Promise<boolean>}
   */
  public async salvar(mensagem: IPadraoMsgNestjs): Promise<boolean> {
    return await this.amqpConnection.publish(
      'amq.direct',
      'rastreador.mensagem',
      Buffer.from(JSON.stringify(mensagem)),
    );
  }

  /**
   * Recebe as mensagens descartadas pela integração, as mensagens recebidas que
   * a integração ainda não da suporte ou que não passaram pela validação. Essas
   * mensagens são enviadas para a fila "rastreador.erro" para serem analisadas depois.
   *
   * @param  {string} mensagem
   * @return {Promise<boolean>}
   */
  public async salvarDesconhecida(mensagem: string): Promise<boolean> {
    return await this.amqpConnection.publish('amq.direct', 'rastreador.erro', Buffer.from(mensagem));
  }
}
