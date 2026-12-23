/* Shared by register-leader.html and member-register.html. */
// Utility function for showing messages
const showMessage = (message, type = 'success') => {
    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${type}`;
    messageDiv.textContent = message;
    document.body.appendChild(messageDiv);
    setTimeout(() => messageDiv.remove(), 4000);
};

// DOM Elements
const leader = document.body.classList.contains('leader-registration');
const registerForm = document.getElementById(leader ? 'leaderRegisterForm' : 'memberRegisterForm');
const successMessage = document.getElementById('successMessage');
const registerBtn = document.getElementById(leader ? 'createTeamBtn' : 'registerBtn');
const registerLabel = registerBtn.textContent;
const teamInput = document.getElementById(leader ? 'teamName' : 'memberTeamCode');
const passwordInput = document.getElementById(leader ? 'leaderPassword' : 'memberPassword');
const confirmPasswordInput = document.getElementById('confirmPassword');
const passwordMatchDiv = document.getElementById('passwordMatch');
const passwordStrengthDiv = document.getElementById('passwordStrength');
const nameError = document.getElementById('nameError');
const emailError = document.getElementById('emailError');
const nameInput = document.getElementById(leader ? 'leaderName' : 'memberName');
const emailInput = document.getElementById(leader ? 'leaderEmail' : 'memberEmail');

// Password requirements elements
const reqLength = document.getElementById('reqLength');
const reqSpecial = document.getElementById('reqSpecial');

// Enhanced password strength checker with special character requirement
function checkPasswordStrength(password) {
    let strength = 0;
    let feedback = '';
    let requirements = {
        length: false,
        special: false
    };

    // Length check (minimum 8 characters)
    if (password.length >= 8) {
        strength++;
        requirements.length = true;
    } else {
        feedback = 'Password must be at least 8 characters';
    }

    // Special character check
    if (/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
        strength++;
        requirements.special = true;
    } else if (!feedback) {
        feedback = 'Special characters can improve strength';
    }

    // Update requirement indicators
    updateRequirementIndicators(requirements);

    // Determine strength level
    if (strength < 2) {
        return { level: 'weak', message: feedback || 'Weak password', requirements };
    } else if (strength === 2) {
        return { level: 'strong', message: 'Strong password', requirements };
    } else {
        return { level: 'strong', message: 'Strong password', requirements };
    }
}

// Update requirement indicators
function updateRequirementIndicators(requirements) {
    // Length requirement
    if (requirements.length) {
        reqLength.className = 'requirement met';
        reqLength.innerHTML = '<span class="requirement-icon" data-lucide="check"></span> At least 8 characters';
    } else {
        reqLength.className = 'requirement unmet';
        reqLength.innerHTML = '<span class="requirement-icon" data-lucide="x"></span> At least 8 characters';
    }

    // Special character requirement
    if (requirements.special) {
        reqSpecial.className = 'requirement met';
        reqSpecial.innerHTML = '<span class="requirement-icon" data-lucide="check"></span> Special characters improve strength (optional)';
    } else {
        reqSpecial.className = 'requirement unmet';
        reqSpecial.innerHTML = '<span class="requirement-icon" data-lucide="x"></span> Special characters improve strength (optional)';
    }
    if (window.WizDeskIcons) window.WizDeskIcons.init();
}

// Password match checker
function checkPasswordMatch() {
    const password = passwordInput.value;
    const confirmPassword = confirmPasswordInput.value;

    if (confirmPassword === '') {
        passwordMatchDiv.className = 'password-match';
        confirmPasswordInput.classList.remove('error', 'success');
        return false;
    }

    if (password === confirmPassword) {
        passwordMatchDiv.innerHTML = '<span class="requirement-icon" data-lucide="check"></span> Passwords match';
        passwordMatchDiv.className = 'password-match success';
        confirmPasswordInput.classList.remove('error');
        confirmPasswordInput.classList.add('success');
        if (window.WizDeskIcons) window.WizDeskIcons.init();
        return true;
    } else {
        passwordMatchDiv.innerHTML = '<span class="requirement-icon" data-lucide="x"></span> Passwords do not match';
        passwordMatchDiv.className = 'password-match error';
        confirmPasswordInput.classList.remove('success');
        confirmPasswordInput.classList.add('error');
        if (window.WizDeskIcons) window.WizDeskIcons.init();
        return false;
    }
}

// Form validation
function validateForm() {
    const name = nameInput.value;
    const email = emailInput.value;
    const password = passwordInput.value;

    // Name validation: Must start with a letter and contain only letters and spaces
    const nameRegex = /^[\p{L}][\p{L}\p{M}\s'.-]*$/u;
    const isNameValid = nameRegex.test(name);

    // Email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const isEmailValid = emailRegex.test(email);

    const passwordStrength = checkPasswordStrength(password);
    const isPasswordValid = passwordStrength.requirements.length;
    const isPasswordMatch = checkPasswordMatch();
    const isFormComplete = name && email && password && teamInput.value;

    // Show/Hide name error
    if (name && !isNameValid) {
        nameError.style.display = 'block';
        nameInput.classList.add('error');
    } else {
        nameError.style.display = 'none';
        nameInput.classList.remove('error');
        if (name) nameInput.classList.add('success');
    }

    // Show/Hide email error
    if (email && !isEmailValid) {
        emailError.style.display = 'block';
        emailInput.classList.add('error');
    } else {
        emailError.style.display = 'none';
        emailInput.classList.remove('error');
        if (email) emailInput.classList.add('success');
    }

    registerBtn.disabled = !(isFormComplete && isNameValid && isEmailValid && isPasswordValid && isPasswordMatch);
}

// Handle direct registration
async function handleRegistration() {
    const name = nameInput.value;
    const email = emailInput.value;
    const password = passwordInput.value;
    const team = leader ? { teamName: teamInput.value } : { teamCode: teamInput.value.toUpperCase() };

    // Disable form fields
    registerForm.querySelectorAll('input').forEach(input => {
        input.disabled = true;
    });

    registerBtn.textContent = leader ? 'Creating Team...' : 'Registering...';
    registerBtn.disabled = true;
    registerBtn.classList.add('loading');

    try {
        // Step 1: Send "Verification" (Creates the user)
        const sendResponse = await fetch(`/api/auth/${leader ? 'send-verification' : 'send-member-verification'}/`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, email, password, ...team })
        });

        const sendResult = await sendResponse.json();

        if (!sendResponse.ok) {
            throw new Error(sendResult.error || 'Failed to initialize registration');
        }

        if (sendResult.verificationSkipped) {
            registerForm.style.display = 'none';
            successMessage.style.display = 'block';
            return;
        }

        // Registration acceptance does not guarantee email delivery.
        const notice = document.createElement('p');
        notice.setAttribute('role', 'status');
        notice.textContent = 'If this address is eligible, check your inbox for a verification link. You can resend below.';
        registerForm.style.display = 'none';
        registerForm.after(notice);
    } catch (error) {
        showMessage(error.message, 'error');
        // Re-enable form fields if failed
        registerForm.querySelectorAll('input').forEach(input => {
            input.disabled = false;
        });
        registerBtn.textContent = registerLabel;
        registerBtn.disabled = false;
        registerBtn.classList.remove('loading');
        validateForm();
    }
}

// Event Listeners
registerBtn.addEventListener('click', handleRegistration);

// Password input event listeners
passwordInput.addEventListener('input', function() {
    const password = this.value;

    if (password.length === 0) {
        passwordStrengthDiv.style.display = 'none';
        passwordInput.classList.remove('error', 'success');
        // Reset requirement indicators
        reqLength.className = 'requirement';
        reqLength.innerHTML = '<span class="requirement-icon">○</span> At least 8 characters';
        reqSpecial.className = 'requirement';
        reqSpecial.innerHTML = '<span class="requirement-icon">○</span> Special characters improve strength (optional)';
    } else {
        const strength = checkPasswordStrength(password);
        passwordStrengthDiv.textContent = strength.message;
        passwordStrengthDiv.className = `password-strength ${strength.level}`;

        if (strength.level === 'weak') {
            passwordInput.classList.add('error');
            passwordInput.classList.remove('success');
        } else {
            passwordInput.classList.remove('error');
            passwordInput.classList.add('success');
        }
    }

    checkPasswordMatch();
    validateForm();
});

confirmPasswordInput.addEventListener('input', function() {
    checkPasswordMatch();
    validateForm();
});

// Add input event listeners to all form fields
registerForm.querySelectorAll('input').forEach(input => {
    input.addEventListener('input', validateForm);
});

// Auto-uppercase team code
if (!leader) {
    teamInput.addEventListener('input', function() {
        this.value = this.value.toUpperCase();
    });
}

// Initialize form validation
validateForm();
