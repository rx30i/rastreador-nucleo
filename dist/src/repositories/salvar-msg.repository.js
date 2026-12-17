"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SalvarMsgRepository = exports.ErroRoteamentoRabbitMq = void 0;
const nestjs_rabbitmq_1 = require("@golevelup/nestjs-rabbitmq");
const common_1 = require("@nestjs/common");
const node_crypto_1 = require("node:crypto");
const enums_1 = require("../enums");
class ErroRoteamentoRabbitMq extends Error {
    codigo = 'NO_ROUTE';
    exchange = enums_1.RABBITMQ_EXCHANGE_DIRETO;
    routingKey = enums_1.RABBITMQ_FILA_RASTREADOR_MENSAGEM;
    constructor() {
        super('Nenhuma fila vinculada à chave de roteamento');
        this.name = 'ErroRoteamentoRabbitMq';
    }
}
exports.ErroRoteamentoRabbitMq = ErroRoteamentoRabbitMq;
let SalvarMsgRepository = class SalvarMsgRepository {
    amqpConnection;
    constructor(amqpConnection) {
        this.amqpConnection = amqpConnection;
    }
    pendentes = new Map();
    configuracao;
    encerrado = false;
    receberDevolucao = (mensagem) => {
        const id = mensagem.properties.messageId;
        if (typeof id !== 'string') {
            return;
        }
        const envio = this.pendentes.get(id);
        if (envio) {
            envio.devolvida = true;
        }
    };
    observarCanal = (canal) => {
        canal.on('return', this.receberDevolucao);
        return Promise.resolve();
    };
    async onModuleDestroy() {
        this.encerrado = true;
        this.pendentes.clear();
        if (!this.configuracao) {
            return;
        }
        await this.configuracao;
        await this.amqpConnection.managedChannel.removeSetup(this.observarCanal, (canal) => {
            canal.off('return', this.receberDevolucao);
            return Promise.resolve();
        });
    }
    verificarAtivo() {
        if (this.encerrado) {
            throw new Error('Publicador encerrado');
        }
    }
    async salvarComConfirmacaoRoteamento(mensagem) {
        this.verificarAtivo();
        this.configuracao ??= this.amqpConnection.managedChannel.addSetup(this.observarCanal);
        await this.configuracao;
        this.verificarAtivo();
        const messageId = (0, node_crypto_1.randomUUID)();
        const envio = { devolvida: false };
        this.pendentes.set(messageId, envio);
        try {
            await this.amqpConnection.publish(enums_1.RABBITMQ_EXCHANGE_DIRETO, enums_1.RABBITMQ_FILA_RASTREADOR_MENSAGEM, Buffer.from(JSON.stringify(mensagem)), { mandatory: true, messageId });
            this.verificarAtivo();
            if (envio.devolvida) {
                throw new ErroRoteamentoRabbitMq();
            }
        }
        finally {
            this.pendentes.delete(messageId);
        }
    }
    async salvar(mensagem) {
        return await this.amqpConnection.publish('amq.direct', 'rastreador.mensagem', Buffer.from(JSON.stringify(mensagem)));
    }
    async salvarDesconhecida(mensagem) {
        return await this.amqpConnection.publish('amq.direct', 'rastreador.erro', Buffer.from(mensagem));
    }
};
exports.SalvarMsgRepository = SalvarMsgRepository;
exports.SalvarMsgRepository = SalvarMsgRepository = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [nestjs_rabbitmq_1.AmqpConnection])
], SalvarMsgRepository);
//# sourceMappingURL=salvar-msg.repository.js.map