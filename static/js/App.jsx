import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import {
  generateRuling,
} from "./api-service";

const HOME_PAGE = "lobby";

function formatRuling(ruling) {
  let resultText = `Winner: ${ruling.winner}\n\n${ruling.reasoning}`;

  if (ruling.factChecks && ruling.factChecks.length > 0) {
    resultText = resultText + "\n\nFact Checks";

    ruling.factChecks.forEach(function (factCheck) {
      resultText = resultText + "\n\n";
      resultText = resultText + factCheck.speaker + ": " + factCheck.claim;
      resultText = resultText + "\nAssessment: " + factCheck.assessment;
      resultText = resultText + "\n" + factCheck.explanation;

      if (factCheck.sources) {
        factCheck.sources.forEach(function (source) {
          resultText =
            resultText + "\nSource: " + source.title + " - " + source.url;
        });
      }
    });
  }

  return resultText;
}

export default function App() {
  const [currentPage, setCurrentPage] = useState(HOME_PAGE);
  const [currentPopup, setCurrentPopup] = useState(null);
  const [socket, setSocket] = useState(null);
  const [roomState, setRoomState] = useState(null);
  const [messages, setMessages] = useState([]);
  const [roomError, setRoomError] = useState("");
  const [recognition, setRecognition] = useState(null);
  const [currentTranscript, setCurrentTranscript] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isSubmittingArgument, setIsSubmittingArgument] = useState(false);
  const [rulingResult, setRulingResult] = useState("");

  function handleGenerateRuling() {
    if (!roomState) {
      return;
    }

    setRulingResult("The bench is deliberating...");

    generateRuling(roomState.roomCode)
      .then(function (ruling) {
        if (!ruling || ruling.error) {
          setRulingResult("Could not generate ruling.");
          return;
        }

        setRulingResult(formatRuling(ruling));

        setRoomState(function (currentRoom) {
          if (!currentRoom) {
            return currentRoom;
          }

          const finishedRoom = Object.assign({}, currentRoom);
          finishedRoom.status = "complete";

          return finishedRoom;
        });
      })
      .catch(function () {
        setRulingResult("Could not generate ruling.");
      });
  }

  function handleOpenCaseClick() {
    setCurrentPopup("openCase");
  }

  function handleJoinCaseClick() {
    setCurrentPopup("joinCase");
  }

  function handleClosePopup() {
    setCurrentPopup(null);
  }

  function handleRoomResponse(response) {
    if (!response || response.error) {
      setRoomError(response ? response.error : "Room action failed.");
      return;
    }

    setRoomError("");
    setRoomState(response.state.room);
    setMessages(response.state.messages);
    setCurrentTranscript("");
    setRulingResult("");
    setIsRecording(false);
    setCurrentPopup(null);
    setCurrentPage("debate");
  }

  function handleCreateCaseSubmit(event) {
    event.preventDefault();

    if (!socket) {
      setRoomError("Socket is not connected yet.");
      return;
    }

    const formData = new FormData(event.currentTarget);

    socket.emit(
      "room:create",
      {
        topic: formData.get("topic"),
        userOneSide: formData.get("userOneSide"),
        userTwoSide: formData.get("userTwoSide"),
      },
      handleRoomResponse,
    );
  }

  function handleJoinCaseSubmit(event) {
    event.preventDefault();

    if (!socket) {
      setRoomError("Socket is not connected yet.");
      return;
    }

    const formData = new FormData(event.currentTarget);

    socket.emit(
      "room:join",
      {
        roomCode: formData.get("roomCode"),
      },
      handleRoomResponse,
    );
  }

  function handleSubmitArgument(event) {
    event.preventDefault();

    if (!socket || !roomState) {
      return;
    }

    const trimmedTranscript = currentTranscript.trim();

    if (!trimmedTranscript || !canRecordArgument) {
      return;
    }

    setIsSubmittingArgument(true);
    setRoomError("");

    socket.emit(
      "room:message",
      {
        roomCode: roomState.roomCode,
        content: trimmedTranscript,
      },
      function (response) {
        setIsSubmittingArgument(false);

        if (response && response.error) {
          setRoomError(response.error);
          return;
        }

        setRoomError("");
        setCurrentTranscript("");
        setRulingResult("");
      },
    );
  }

  function handleStartRecording() {
    if (!recognition) {
      console.log("Speech recognition not available.");
      return;
    }

    setCurrentTranscript("");
    setIsRecording(true);
    recognition.start();
  }

  function handleStopRecording() {
    if (!recognition) {
      return;
    }

    recognition.stop();
    setIsRecording(false);
  }

  function handleResetCapture() {
    if (recognition && isRecording) {
      recognition.stop();
    }

    setCurrentTranscript("");
    setIsRecording(false);
  }
  useEffect(function () {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      console.log("Speech recognition is not supported in this browser.");
      return;
    }

    const recognitionInstance = new SpeechRecognition();
    recognitionInstance.continuous = true;
    recognitionInstance.interimResults = true;
    recognitionInstance.lang = "en-US";

    recognitionInstance.onresult = function (event) {
      let transcript = "";

      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }

      setCurrentTranscript(transcript);
    };

    recognitionInstance.onend = function () {
      setIsRecording(false);
    };

    recognitionInstance.onerror = function (event) {
      console.log("Speech recognition error:", event.error);
      setIsRecording(false);
    };

    setRecognition(recognitionInstance);
  }, []);

  useEffect(
    function () {
      const nextSocket = io({
        withCredentials: true,
      });

      nextSocket.on("connect_error", function (error) {
        setRoomError(error.message);
      });

      nextSocket.on("room:state", function (state) {
        setRoomState(state.room);
        setMessages(state.messages);
        setCurrentPopup(null);
        setCurrentPage("debate");
      });

      nextSocket.on("room:message", function (message) {
        setRulingResult("");
        setMessages(function (currentMessages) {
          const alreadyAdded = currentMessages.some(function (currentMessage) {
            return currentMessage.id === message.id;
          });

          if (alreadyAdded) {
            return currentMessages;
          }

          return [...currentMessages, message];
        });
      });

      nextSocket.on("room:ruling", function (ruling) {
        setRulingResult(formatRuling(ruling));

        setRoomState(function (currentRoom) {
          if (!currentRoom) {
            return currentRoom;
          }

          const finishedRoom = Object.assign({}, currentRoom);
          finishedRoom.status = "complete";

          return finishedRoom;
        });
      });

      setSocket(nextSocket);

      return function () {
        nextSocket.disconnect();
      };
    },
    [],
  );

  // TODO: no authentication yet. Player identity must be rebuilt.
  const currentUser = null;
  const activePage = currentPage;

  const mySide =
    roomState && currentUser && roomState.userOneId === currentUser.id
      ? roomState.userOneSide
      : roomState
        ? roomState.userTwoSide
        : "";

  const maxPerPlayer = 3;
  const maxTotal = maxPerPlayer * 2;
  const playerOneCount = roomState
    ? messages.filter(function (message) {
        return message.userId === roomState.userOneId;
      }).length
    : 0;
  const playerTwoCount = roomState
    ? messages.filter(function (message) {
        return message.userId === roomState.userTwoId;
      }).length
    : 0;
  const myCount =
    roomState && currentUser && roomState.userOneId === currentUser.id
      ? playerOneCount
      : playerTwoCount;

  const hitMyLimit = myCount >= maxPerPlayer;

  let nextPlayerId = null;

  if (roomState) {
    nextPlayerId = roomState.userOneId;
  }

  if (messages.length > 0 && roomState) {
    const latestMessage = messages[messages.length - 1];

    if (latestMessage.userId === roomState.userOneId) {
      nextPlayerId = roomState.userTwoId;
    } else {
      nextPlayerId = roomState.userOneId;
    }
  }

  const isMyTurn = currentUser && nextPlayerId === currentUser.id;

  const canRecordArgument =
    roomState &&
    roomState.status === "active" &&
    !hitMyLimit &&
    isMyTurn &&
    !isSubmittingArgument;

  const canSubmitArgument =
    canRecordArgument && currentTranscript.trim().length > 0;

  const canGenerateRuling = roomState && messages.length === maxTotal;

  function getPlayerName(userId) {
    if (!roomState) {
      return "Unknown";
    }

    if (userId === roomState.userOneId) {
      return "Player A";
    }

    if (userId === roomState.userTwoId) {
      return "Player B";
    }

    return "Unknown";
  }

  return (
    <>

      {true && (
        <>
          <div className="header">
            <div className="header-title">
              <h1>CourtClash</h1>
            </div>

            <div className="header-nav">
              <div
                data-page="lobby"
                id="lobby"
                onClick={() => setCurrentPage("lobby")}
              >
                <p>Lobby</p>
              </div>
            </div>
          </div>

          {activePage === "lobby" && (
            <div className="lobby-page" id="lobbyPage">
              <section className="hero">
                <div className="hero-icon">&#9878;</div>
                <h1>Order in the Court</h1>
                <div className="title-rule"></div>
                <p>
                  Bring an opponent, take the stand, and argue by voice. When
                  all arguments are heard, the AI bench delivers its ruling.
                </p>

                <div className="hero-actions">
                  <button
                    className="button primary-button"
                    id="open-case-button"
                    type="button"
                    onClick={handleOpenCaseClick}
                  >
                    Open a New Case
                  </button>

                  <button
                    className="button secondary-button"
                    id="join-case-button"
                    type="button"
                    onClick={handleJoinCaseClick}
                  >
                    <span>&#9878;</span>
                    Join a Case
                  </button>
                </div>
              </section>

              <section className="steps">
                <h2>How Proceedings Unfold</h2>

                <div className="step-list">
                  <article className="step-card">
                    <div className="step-heading">
                      <span className="step-icon">&#9900;</span>
                      <span className="step-number">1</span>
                    </div>
                    <h3>Open a Case</h3>
                    <p>
                      Set the topic and your assigned side. Share the case
                      number with your opponent to begin.
                    </p>
                  </article>

                  <article className="step-card">
                    <div className="step-heading">
                      <span className="step-icon">&#9874;</span>
                      <span className="step-number">2</span>
                    </div>
                    <h3>Take the Stand</h3>
                    <p>
                      Alternate turns - opening, argument, rebuttal. Speak your
                      piece and have it transcribed.
                    </p>
                  </article>

                  <article className="step-card">
                    <div className="step-heading">
                      <span className="step-icon">&#9878;</span>
                      <span className="step-number">3</span>
                    </div>
                    <h3>The Ruling</h3>
                    <p>
                      The AI bench reviews the full record and rules on
                      strength, relevance, consistency, and credibility.
                    </p>
                  </article>
                </div>
              </section>
            </div>
          )}




          {activePage === "debate" && roomState && (
            <div className="debate-page">
              <button
                className="button secondary-button"
                type="button"
                onClick={() => setCurrentPage(HOME_PAGE)}
              >
                &larr; Back to Lobby
              </button>

              <section className="debate-header">
                <div>
                  <p className="room-code-label">Room Code</p>
                  <h2>{roomState.roomCode}</h2>
                </div>
                <div>
                  <p className="room-code-label">Your Side</p>
                  <h2>{mySide}</h2>
                </div>
              </section>

              <section className="debate-topic">
                <h2>{roomState.topic}</h2>
                <p>
                  {roomState.status === "waiting"
                    ? "Waiting for the second debater to join."
                    : "Both debaters are in the room."}
                </p>
                <p>
                  To continue this debate, share Room Code{" "}
                  <strong>{roomState.roomCode}</strong> with your partner so
                  they can rejoin from the Lobby.
                </p>
              </section>

              <section className="transcript-panel">
                <h3>Live Transcript</h3>
                <div className="message-list">
                  {messages.length === 0 && <p>No transcript yet.</p>}
                  {messages.map(function (message) {
                    return (
                      <article
                        className={
                          message.userId === currentUser.id
                            ? "message own-message"
                            : "message"
                        }
                        key={message.id}
                      >
                        <strong>{getPlayerName(message.userId)}</strong>
                        <span className="message-meta">
                          {message.user ? message.user.email : "Unknown user"}
                        </span>
                        <p>{message.content}</p>
                      </article>
                    );
                  })}
                </div>

                {roomError && <p className="auth-error">{roomError}</p>}
              </section>

              <section className="argument-panel">
                <div className="argument-panel-header">
                  <div>
                    <h3>Voice Argument</h3>
                    <p>
                      {roomState.status === "active"
                        ? `${currentUser ? getPlayerName(currentUser.id) : "You"}: ${myCount} / ${maxPerPlayer} submitted`
                        : "Waiting for both debaters before recording begins."}
                    </p>
                  </div>

                  <div className="argument-counts">
                    <span>
                      Player A: {playerOneCount} / {maxPerPlayer}
                    </span>
                    <span>
                      Player B: {playerTwoCount} / {maxPerPlayer}
                    </span>
                    <span>
                      Total: {messages.length} / {maxTotal}
                    </span>
                  </div>
                </div>

                <div className="voice-actions">
                  <button
                    className="button primary-button"
                    type="button"
                    onClick={handleStartRecording}
                    disabled={!canRecordArgument || isRecording || !recognition}
                  >
                    Start Recording
                  </button>

                  <button
                    className="button secondary-button"
                    type="button"
                    onClick={handleStopRecording}
                    disabled={!isRecording}
                  >
                    Stop Recording
                  </button>

                  <span className="recording-status">
                    {isRecording ? "Recording..." : "Idle"}
                  </span>
                </div>

                <form className="argument-form" onSubmit={handleSubmitArgument}>
                  <label className="field" htmlFor="transcript-box">
                    <span>Transcript Preview</span>
                    <textarea
                      id="transcript-box"
                      value={currentTranscript}
                      onChange={(event) =>
                        setCurrentTranscript(event.target.value)
                      }
                      placeholder="Record or type one argument here..."
                      rows="5"
                      disabled={!canRecordArgument}
                    />
                  </label>

                  {hitMyLimit && (
                    <p className="auth-error">
                      You have submitted all {maxPerPlayer} of your arguments.
                    </p>
                  )}

                  <div className="argument-actions">
                    <button
                      className="submit-button"
                      type="submit"
                      disabled={!canSubmitArgument}
                    >
                      {isSubmittingArgument
                        ? "Analyzing..."
                        : "Submit Argument"}
                    </button>

                    <button
                      className="button secondary-button"
                      type="button"
                      onClick={handleResetCapture}
                      disabled={!currentTranscript && !isRecording}
                    >
                      Reset Capture
                    </button>

                    <button
                      className="button primary-button"
                      type="button"
                      onClick={handleGenerateRuling}
                      disabled={!canGenerateRuling}
                    >
                      Generate Ruling
                    </button>
                  </div>
                </form>

                <div className="ruling-output">
                  <h3>AI Ruling</h3>
                  {rulingResult ? (
                    <pre>{rulingResult}</pre>
                  ) : (
                    <p>
                      Submit arguments, then generate a ruling from the record.
                    </p>
                  )}
                </div>
              </section>
            </div>
          )}

          {currentPopup === "openCase" && (
            <div
              className="popup-bg"
              id="open-case-popup"
              onClick={handleClosePopup}
            >
              <section
                className="case-popup"
                onClick={(event) => event.stopPropagation()}
              >
                <button
                  className="close-button"
                  type="button"
                  aria-label="Close"
                  onClick={handleClosePopup}
                >
                  &times;
                </button>
                <h2>File a New Case</h2>
                <div className="popup-line"></div>

                <form className="case-form" onSubmit={handleCreateCaseSubmit}>
                  <label className="field">
                    <span>Topic for Debate</span>
                    <input
                      name="topic"
                      type="text"
                      placeholder="e.g. Will AI replace Software Engineers?"
                    />
                  </label>

                  <div className="split-fields">
                    <label className="field">
                      <span>Plaintiff (You) Argues</span>
                      <input
                        name="userOneSide"
                        type="text"
                        placeholder="e.g. For"
                      />
                    </label>

                    <label className="field">
                      <span>Defense (Opponent) Argues</span>
                      <input
                        name="userTwoSide"
                        type="text"
                        placeholder="e.g. Against"
                      />
                    </label>
                  </div>

                  {roomError && <p className="auth-error">{roomError}</p>}

                  <button className="submit-button" type="submit">
                    Convene the Court
                  </button>
                </form>
              </section>
            </div>
          )}


          {currentPopup === "joinCase" && (
            <div
              className="popup-bg"
              id="join-case-popup"
              onClick={handleClosePopup}
            >
              <section
                className="case-popup"
                onClick={(event) => event.stopPropagation()}
              >
                <button
                  className="close-button"
                  type="button"
                  aria-label="Close"
                  onClick={handleClosePopup}
                >
                  &times;
                </button>
                <h2>Enter the Chamber</h2>
                <div className="popup-line"></div>

                <form className="case-form" onSubmit={handleJoinCaseSubmit}>
                  <label className="field">
                    <span>Case Number</span>
                    <input
                      className="case-code-input"
                      name="roomCode"
                      type="text"
                      placeholder="ABC123"
                    />
                  </label>

                  {roomError && <p className="auth-error">{roomError}</p>}

                  <button className="submit-button" type="submit">
                    Take the Stand
                  </button>
                </form>
              </section>
            </div>
          )}
        </>
      )}
    </>
  );
}
