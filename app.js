const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const dotenv = require("dotenv");
const { sequelize } = require("./datasource");

dotenv.config();

const { User, linkUserModels } = require("./models/users");
const { Case, linkCaseModels } = require("./models/cases");
const { Message, linkMessageModels } = require("./models/debate_messages");

const { DebateAnalysis, linkDebateAnalysisModels} = require("./models/debate_analysis");

const { router: aiRouter, getAiRuling, analyzeDebateTurn} = require("./routers/ai_router");

const dbStuff = { User, Case, Message,DebateAnalysis };
linkUserModels(dbStuff);
linkCaseModels(dbStuff);
linkMessageModels(dbStuff);
linkDebateAnalysisModels(dbStuff);

const app = express();
const PORT = process.env.PORT || 3000;

const frontendUrl = (
  process.env.FRONTEND_URL || "http://localhost:3000"
).replace(/\/+$/, "");

app.use(express.json());
app.use(express.static("static"));
app.use("/ai", aiRouter);

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: frontendUrl,
    credentials: true,
  },
});

const MAX_ARGUMENTS_PER_PLAYER = 3;
const MAX_ARGUMENTS_TOTAL = MAX_ARGUMENTS_PER_PLAYER * 2;

function totalRubricScore(playerRubric) {
  if (!playerRubric) {
    return null;
  }

  const categoryNames = Object.keys(playerRubric);

  let total = 0;

  for (let index = 0; index < categoryNames.length; index += 1) {
    const categoryName = categoryNames[index];
    const categoryScore = playerRubric[categoryName];

    if (typeof categoryScore === "number") {
      total = total + categoryScore;
    }
  }

  return total;
}

function randomCode() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

async function getRoomCode() {
  let roomCode = randomCode();
  let found = await Case.findOne({ where: { roomCode } });

  while (found) {
    roomCode = randomCode();
    found = await Case.findOne({ where: { roomCode } });
  }

  return roomCode;
}

function cleanCase(debateCase) {
  return {
    id: debateCase.id,
    roomCode: debateCase.roomCode,
    topic: debateCase.topic,
    status: debateCase.status,
    userOneId: debateCase.userOneId,
    userTwoId: debateCase.userTwoId,
    userOneSide: debateCase.userOneSide,
    userTwoSide: debateCase.userTwoSide,
    winnerUserId: debateCase.winnerUserId,
    userOneScore: debateCase.userOneScore,
    userTwoScore: debateCase.userTwoScore,
    verdictSummary: debateCase.verdictSummary,
  };
}

async function getState(debateCase) {
  const messages = await Message.findAll({
    where: { caseId: debateCase.id },
    include: { model: User, as: "user", attributes: ["id", "name", "email"] },
    order: [["createdAt", "ASC"]],
  });

  return {
    room: cleanCase(debateCase),
    messages: messages.map((message) => ({
      id: message.id,
      caseId: message.caseId,
      userId: message.userId,
      content: message.content,
      createdAt: message.createdAt,
      user: message.user,
    })),
  };
}

function userInRoom(debateCase, userId) {
  return debateCase.userOneId === userId || debateCase.userTwoId === userId;
}

function getPlayerName(debateCase, userId) {
  if (debateCase.userOneId === userId) {
    return "Player A";
  }

  if (debateCase.userTwoId === userId) {
    return "Player B";
  }

  return "Unknown";
}

io.on("connection", (socket) => {
  // TODO: no authentication yet. Player identity must be rebuilt.
  const user = null;

  socket.on("room:create", async (data, callback) => {
    try {
      const topic = data.topic.trim();
      const userOneSide = data.userOneSide.trim();
      const userTwoSide = data.userTwoSide.trim();

      if (!topic || !userOneSide || !userTwoSide) {
        return callback({ error: "Topic and sides are required." });
      }

      const debateCase = await Case.create({
        topic,
        roomCode: await getRoomCode(),
        userOneId: user.id,
        userTwoId: user.id,
        userOneSide,
        userTwoSide,
        status: "waiting",
      });

      socket.join(debateCase.roomCode);
      callback({ state: await getState(debateCase) });
    } catch (error) {
      console.error("room:create failed:", error);
      callback({ error: "Could not create room." });
    }
  });

  socket.on("room:join", async (data, callback) => {
    try {
      const roomCode = data.roomCode.trim().toUpperCase();
      const debateCase = await Case.findOne({ where: { roomCode } });

      if (!debateCase) {
        return callback({ error: "Room not found." });
      }

      if (debateCase.status === "waiting" && debateCase.userOneId !== user.id) {
        await debateCase.update({ userTwoId: user.id, status: "active" });
      }

      if (!userInRoom(debateCase, user.id)) {
        return callback({ error: "This room already has two debaters." });
      }

      socket.join(roomCode);
      const state = await getState(debateCase);
      io.to(roomCode).emit("room:state", state);
      callback({ state });
    } catch (error) {
      callback({ error: "Could not join room." });
    }
  });

  socket.on("room:message", async (data, callback) => {
    try {
      const roomCode = data.roomCode.trim().toUpperCase();
      const content = data.content.trim();
      const debateCase = await Case.findOne({ where: { roomCode } });

      if (!debateCase || !userInRoom(debateCase, user.id)) {
        return callback({ error: "You are not allowed to post in this room." });
      }

      if (!content) {
        return callback({ error: "Message cannot be empty." });
      }

      const latestMessage = await Message.findOne({
      where: { caseId: debateCase.id },
      order: [
        ["createdAt", "DESC"],
        ["id", "DESC"],
      ],
    });

    if (latestMessage && latestMessage.analysisStatus !== "complete") {
      return callback({
        error: "Wait for the previous argument analysis to finish.",
      });
    }

    let expectedUserId = debateCase.userOneId;

    if (latestMessage) {
      if (latestMessage.userId === debateCase.userOneId) {
        expectedUserId = debateCase.userTwoId;
      } else {
        expectedUserId = debateCase.userOneId;
      }
    }

    if (user.id !== expectedUserId) {
      return callback({ error: "It is not your turn." });
    }

    const messageCount = await Message.count({
      where: { caseId: debateCase.id, userId: user.id },
    });

      if (messageCount >= MAX_ARGUMENTS_PER_PLAYER) {
      return callback({
        error: `You have already submitted ${MAX_ARGUMENTS_PER_PLAYER} arguments.`,
      });
    }

      const message = await Message.create({
        caseId: debateCase.id,
        userId: user.id,
        content,
      });

      try {
          await analyzeDebateTurn(debateCase.id, message.id);
        } catch (error) {
          console.error("Debate analysis failed:", error);
          await message.destroy();

          return callback({
            error: "Could not analyze your argument. Please submit it again.",
          });
        }

      const savedMessage = await Message.findByPk(message.id, {
        include: {
          model: User,
          as: "user",
          attributes: ["id", "name", "email"],
        },
      });

      io.to(roomCode).emit("room:message", {
        id: savedMessage.id,
        caseId: savedMessage.caseId,
        userId: savedMessage.userId,
        content: savedMessage.content,
        createdAt: savedMessage.createdAt,
        user: savedMessage.user,
        
      });

      callback({ ok: true });
    } catch (error) {
      callback({ error: "Could not send message." });
    }
  });

  socket.on("room:ruling", async (data, callback) => {
    try {
      const roomCode = data.roomCode.trim().toUpperCase();
      const debateCase = await Case.findOne({ where: { roomCode } });

      if (!debateCase || !userInRoom(debateCase, user.id)) {
        return callback({ error: "Room problem." });
      }

      if (debateCase.status === "complete" && debateCase.ruling) {
        io.to(roomCode).emit("room:ruling", debateCase.ruling);
        return callback({ ok: true });
      }

      const messages = await Message.findAll({
        where: { caseId: debateCase.id },
        order: [
            ["createdAt", "ASC"],
            ["id", "ASC"],
          ],
      });

      if (messages.length < MAX_ARGUMENTS_TOTAL) {
        return callback({
          error: "Both debaters must finish their arguments first.",
        });
      }

      const args = messages.map((message) => ({
        speaker: getPlayerName(debateCase, message.userId),
        text: message.content,
      }));

      const savedDebateAnalysis = await DebateAnalysis.findOne({
        where: { caseId: debateCase.id },
      });

      if (!savedDebateAnalysis) {
        return callback({ error: "Debate analysis is not ready." });
      }

      const ruling = await getAiRuling(debateCase.topic, args, savedDebateAnalysis.analysis);

      let winnerUserId = null;

      if (ruling.winner === "Player A") {
        winnerUserId = debateCase.userOneId;
      } else if (ruling.winner === "Player B") {
        winnerUserId = debateCase.userTwoId;
      }

      let rubric = ruling.rubric_breakdown;

      if (!rubric) {
        rubric = {};
      }

      const userOneScore = totalRubricScore(rubric.playerA);
      const userTwoScore = totalRubricScore(rubric.playerB);

      await debateCase.update({
        status: "complete",
        winnerUserId: winnerUserId,
        verdictSummary: ruling.reasoning,
        userOneScore: userOneScore,
        userTwoScore: userTwoScore,
        ruling: ruling,
        completedAt: new Date(),
      });

      io.to(roomCode).emit("room:ruling", ruling);
      callback({ ok: true });
    } catch (error) {
      console.error("room:ruling failed:", error);
      callback({ error: "Could not generate ruling." });
    }
  });
});

async function startServer() {
  try {
    await sequelize.authenticate();
    await sequelize.sync({ alter: true });
    console.log("Database connected successfully.");

    server.listen(PORT, () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error("Unable to connect to the database:", error);
  }
}

startServer();
