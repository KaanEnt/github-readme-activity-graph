import express, { Application } from 'express';
import cors from 'cors';
import { Handlers } from './handlers';

const app: Application = express();
const port = process.env.PORT || 5100;

app.use(express.urlencoded({ extended: false }));
app.use(cors());

const handlers = new Handlers();

app.get('/', handlers.getRoot);
//Get Graph
app.get('/graph', handlers.getGraph);

app.get('/data', handlers.getData);

// On Vercel the platform owns the socket, so binding a port there crashes the
// function. Listen only when this file is run directly.
if (!process.env.VERCEL) {
    app.listen(port, (): void => {
        console.log(`Server is Running on Port ${port}`);
    });
}

export default app;
