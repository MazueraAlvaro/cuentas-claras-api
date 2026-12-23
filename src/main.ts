import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';

export async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.RMQ,
    options: {
      urls: [process.env.RABBITMQ_URL],
      queue: process.env.RABBITMQ_TX_PARSED_QUEUE,
      queueOptions: {
        durable: false,
      },
      noAck: false,
    },
  });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe());
  app.enableCors();

  // El servidor HTTP abre PRIMERO, a propósito. Al revés, una cola lenta o
  // caída dejaba la API entera sin responder —front y bot incluidos— porque
  // amqp-connection-manager reintenta para siempre en vez de fallar, así que
  // `startAllMicroservices()` no resolvía nunca y `listen()` no llegaba a
  // ejecutarse. La cola pertenece al pipeline de transacciones, que está
  // abandonado; no vale lo que costaba.
  await app.listen(process.env.PORT || 3000);

  // Y no se espera. Cuando el broker simplemente no está, quien avisa es la
  // propia librería ("Connection to transport failed. Trying to reconnect...",
  // ya después de que la app arrancó). Este catch cubre el otro caso: que la
  // promesa sí se rechace, que sin atender tumbaría el proceso entero.
  app.startAllMicroservices().catch((error) => {
    new Logger('Bootstrap').error(
      'No se pudo conectar con RabbitMQ; la API sigue sirviendo HTTP. Los eventos de transacciones no se consumirán hasta que vuelva.',
      error instanceof Error ? error.stack : String(error),
    );
  });
}

if (require.main === module) {
  bootstrap();
}
