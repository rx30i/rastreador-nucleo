import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { type OnModuleDestroy } from '@nestjs/common';
import { IPadraoMsgNestjs } from '../contracts';
export declare class ErroRoteamentoRabbitMq extends Error {
    readonly codigo = "NO_ROUTE";
    readonly exchange = "amq.direct";
    readonly routingKey = "rastreador.mensagem";
    constructor();
}
export declare class SalvarMsgRepository implements OnModuleDestroy {
    private readonly amqpConnection;
    constructor(amqpConnection: AmqpConnection);
    private readonly pendentes;
    private configuracao?;
    private encerrado;
    private readonly receberDevolucao;
    private readonly observarCanal;
    onModuleDestroy(): Promise<void>;
    private verificarAtivo;
    salvarComConfirmacaoRoteamento(mensagem: IPadraoMsgNestjs): Promise<void>;
    salvar(mensagem: IPadraoMsgNestjs): Promise<boolean>;
    salvarDesconhecida(mensagem: string): Promise<boolean>;
}
