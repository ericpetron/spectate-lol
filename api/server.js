// --- Riot Spectator API Server (server.js) ---

// 1. Dependencies and Setup
const express = require('express');
const axios = require('axios');
// Require dotenv to load environment variables from .env file
require('dotenv').config();

const app = express();
const PORT = 3001; // The frontend (index.html) will communicate with this port

// Check for the API Key
const API_KEY = process.env.API_KEY;
if (!API_KEY) {
    console.error("FATAL ERROR: RIOT_API_KEY is not set in the .env file.");
    process.exit(1);
}

// Middleware setup
app.use(express.json());

// Enable CORS for the frontend running on a different port (e.g., 5000)
// In a production environment, restrict this to your specific frontend URL.
app.use((req, res, next) => {
    // You should restrict this to your actual frontend domain/port in a real application
    res.header('Access-Control-Allow-Origin', '*'); 
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
    next();
});

// Helper function for API routing
// Account-v1 uses regional routing (AMERICAS, ASIA, EUROPE)
const getRegionalRoute = (platformId) => {
    if (['NA1', 'BR1', 'LA1', 'LA2'].includes(platformId)) return 'americas';
    if (['KR', 'JP1'].includes(platformId)) return 'asia';
    // Default to Europe for most others (EUW1, EUN1, TR1, RU, OC1)
    return 'europe';
};

// Helper function to make API calls with retry/exponential backoff
const riotApiCall = async (url, region, maxRetries = 3) => {
    let currentRetry = 0;
    while (currentRetry < maxRetries) {
        try {
            const fullUrl = `https://${region}.api.riotgames.com/${url}`;
            console.log(`[API] Fetching: ${fullUrl}`);

            const response = await axios.get(fullUrl, {
                headers: {
                    "X-Riot-Token": API_KEY,
                },
            });
            return response.data; // Return the data payload
        } catch (error) {
            currentRetry++;
            const status = error.response ? error.response.status : 'N/A';
            
            // Log error
            console.error(`[ERROR] API Call failed (Status: ${status}). Attempt ${currentRetry}/${maxRetries}.`);

            // Check for 429 (Rate Limit) or 5xx (Server Error) to retry
            if (status === 429 || (status >= 500 && status < 600)) {
                if (currentRetry < maxRetries) {
                    // Exponential backoff: delay = 2^retry seconds (1s, 2s, 4s)
                    const delay = Math.pow(2, currentRetry) * 1000; 
                    console.log(`[RETRY] Waiting ${delay / 1000}s before retrying...`);
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
            } else {
                // Non-retryable error (e.g., 404 Not Found, 403 Forbidden)
                throw error; 
            }
        }
    }
    throw new Error("Riot API call failed after all retries.");
};

// --- 2. Main API Endpoint ---
// e.g., GET /spectate/Faker/KR1/KR
app.get('/spectate/:gameName/:tagLine/:platformId', async (req, res) => {
    const { gameName, tagLine, platformId } = req.params;
    const regionalRoute = getRegionalRoute(platformId);

    try {
        // --- Step 1: Get PUUID (using Account-v1 regional endpoint) ---
        console.log("--- Step 1: Fetching PUUID ---");
        const accountData = await riotApiCall(
            `riot/account/v1/accounts/by-riot-id/${gameName}/${tagLine}`, 
            regionalRoute
        );
        const puuid = accountData.puuid;
        platformIdLower = platformId.toLowerCase()
        // --- Step 2: Get Summoner ID (using Summoner-v4 platform endpoint) ---
        console.log("--- Step 2: Fetching Summoner Data ---");
        const summonerData = await riotApiCall(
            `lol/summoner/v4/summoners/by-puuid/${puuid}`, 
            platformIdLower
        );
        console.log("Sumonner data:", summonerData);
        const encryptedSummonerId = summonerData.puuid;

        // --- Step 3: Get Active Game Info (using Spectator-v4 platform endpoint) ---
        console.log("--- Step 3: Fetching Active Game Info ---");
        const gameData = await riotApiCall(
            `lol/spectator/v5/active-games/by-summoner/${encryptedSummonerId}`, 
            platformIdLower
        );
        // TODO ADD SOME CODE HERE

        // --- 4. Final Data Construction ---
        const spectatorData = {
            gameId: gameData.gameId,
            encryptionKey: gameData.observers.encryptionKey,
            platformId: platformId
        };
        
        console.log("[SUCCESS] Spectator data retrieved:", spectatorData);
        // Send the core data needed for the client-side spectator command
        console.log(spectatorData);
        res.json({ success: true, data: spectatorData });

    } catch (error) {
        const status = error.response ? error.response.status : 500;
        let message = "An unknown error occurred.";

        if (status === 404) {
            message = `Player ${gameName}#${tagLine} is not currently in an active, spectatable game in region ${platformId}.`;
        } else if (status === 403) {
            message = "Forbidden: Invalid API Key or API Key expired.";
        } else if (error.message.includes("failed after all retries")) {
            message = "Riot API is currently unresponsive or rate limit exceeded.";
        } else {
            message = error.message;
        }

        console.error(`[API FAIL] Status ${status}: ${message}`);
        res.status(status).json({ success: false, message: message });
    }
});

// --- 3. Start Server ---
app.listen(PORT, () => {
    console.log(`\nServer is running on http://localhost:${PORT}`);
    console.log('Riot API Key Status: READY');
});
