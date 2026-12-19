import app from './api/index.js';

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`ticketR listening on ${PORT}`));
