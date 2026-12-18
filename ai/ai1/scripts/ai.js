// AI Chat Bot v1 - Core Functionality with XSS Security

// XSS Security Functions
const escapeHtml = (text) => {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
};

const sanitizeResponse = (text) => {
    // First escape all HTML to prevent XSS
    const escaped = escapeHtml(text);
    
    // Then safely apply formatting using escaped content
    return escaped
        .replace(/###\s+(.*)/g, "<h3>$1</h3>")
        .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
        .replace(/^\s*-\s+(.+)/gm, "<li>$1</li>")
        .replace(/^\s*\d+\.\s+(.+)/gm, "<li>$1</li>");
};

const handleMessage = async () => {
const input = document.getElementById("message-input"),
  chatContainer = document.getElementById("chat-container"),
  message = input.value.trim();

// Enhanced input validation
if (!message || message.length > 50) return;

// Securely insert user message with HTML escaping
const userMessageDiv = document.createElement('div');
userMessageDiv.className = 'user-message';
userMessageDiv.textContent = message;
chatContainer.appendChild(userMessageDiv);

input.value = "";

// Update character counter after clearing input
updateCharCount();

try {
const apiKey = sessionStorage.getItem("ai1_openai_api_key");
if (!apiKey) {
    throw new Error("Save your personal OpenAI API key above before sending a message.");
}

const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: message }],
        max_tokens: 500
    })
});

if (!response.ok) {
    const messages = {
        400: "OpenAI could not accept this request. Check your message and API settings.",
        401: "OpenAI did not accept this key. Check it and save it again.",
        403: "This key does not have access to the requested model or service.",
        429: "OpenAI rate limit or quota reached. Check your account and try again later."
    };
    throw new Error(messages[response.status] || `OpenAI request failed (HTTP ${response.status}).`);
}

const data = await response.json();
const reply = data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content
    : "";
if (typeof reply !== "string" || !reply.trim()) {
    throw new Error("OpenAI returned an empty response. Please try again.");
}

// Sanitize the AI response to prevent XSS
const formattedText = sanitizeResponse(reply);

// Create AI message element
const aiMessageDiv = document.createElement('div');
aiMessageDiv.className = 'ai-message';

aiMessageDiv.innerHTML = formattedText;

chatContainer.appendChild(aiMessageDiv);

// Auto scroll to bottom
chatContainer.scrollTop = chatContainer.scrollHeight;

} catch (error) {
const errorDiv = document.createElement('div');
errorDiv.className = 'ai-message';
errorDiv.textContent = error.message || "Unable to reach OpenAI. Please try again.";
chatContainer.appendChild(errorDiv);
}
};

// Character Counter Functionality
const updateCharCount = () => {
    const input = document.getElementById("message-input");
    const charCount = document.getElementById("char-count");
    const currentLength = input.value.length;
    
    charCount.textContent = currentLength;
    
    // Change color based on character count
    if (currentLength >= 45) {
        charCount.style.color = "#ff6b6b"; // Red when near limit
    } else if (currentLength >= 35) {
        charCount.style.color = "#ffa500"; // Orange when getting close
    } else {
        charCount.style.color = "#666"; // Gray default
    }
};

// Event Listeners  
document.getElementById("send-btn").onclick = handleMessage;

document.getElementById("message-input").addEventListener("keypress", (e) => {
    if (e.key === "Enter") {
        e.preventDefault();
        handleMessage();
    }
});

// Add character counter event listener
document.getElementById("message-input").addEventListener("input", updateCharCount);

const apiKeyInput = document.getElementById("openai-api-key");
const apiKeyStatus = document.getElementById("api-key-status");
const savedApiKey = sessionStorage.getItem("ai1_openai_api_key");
if (savedApiKey) {
    apiKeyInput.value = savedApiKey;
    apiKeyStatus.textContent = "A key is saved for this browser session.";
}

document.getElementById("save-api-key").addEventListener("click", () => {
    const key = apiKeyInput.value.trim();
    if (key) {
        sessionStorage.setItem("ai1_openai_api_key", key);
        apiKeyStatus.textContent = "Key saved for this browser session.";
    } else {
        sessionStorage.removeItem("ai1_openai_api_key");
        apiKeyStatus.textContent = "Saved key removed.";
    }
});

// Initialize character counter and AI greeting on page load
document.addEventListener("DOMContentLoaded", () => {
    updateCharCount();
    
    // Add AI greeting message
    const chatContainer = document.getElementById("chat-container");
    const greetingDiv = document.createElement('div');
    greetingDiv.className = 'ai-message';
    greetingDiv.textContent = "Hello! How can I help you today?";
    chatContainer.appendChild(greetingDiv);
});

// Back button navigation function
function navigateBack() {
    console.log('Back button clicked!'); // Debug log
    
    // Simple direct navigation - most reliable method
    try {
        window.location.href = '../../../Games.html';
        console.log('Navigation attempted'); // Debug log
    } catch (error) {
        console.error('Navigation failed:', error);
        // Alternative method using absolute path
        window.location.href = '/Games.html';
    }
}