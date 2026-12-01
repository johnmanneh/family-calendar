const pool = require('../../config/db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const validateRegister = require('../../utils/validation/registerValidation');
const {errorResponse,successResponse} = require('../../utils/response/responseHandlers');

const register = async (req, res) => {
  const { first_name, last_name, age, address, occupation, email, password } = req.body;

  try {

    // Validate user input
    const {isValid, message} = validateRegister(req.body);
    if (!isValid) {
      return errorResponse(res, 400, message);
    }

    // Check if user already exists
    const userExists = await pool.query(
      'SELECT * FROM users WHERE email = $1',
      [email]
    );

    if (userExists.rows.length > 0) {
      return errorResponse(res, 400, 'User already exists');
    }

    // Hash the password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Save user to database
    const newUser = await pool.query(
      `INSERT INTO users (first_name, last_name, age, address, occupation, email, password)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, first_name, last_name, email`,
      [first_name, last_name, age, address, occupation, email, hashedPassword]
    );

    const userId = newUser.rows[0].id;

    // Personal space behind the scenes so the user can use the app immediately.
    // It stays hidden (no name or code shown) until they create a family or join one.
    const { generateLongCode, generateShortCode, storedShortCode } = require('../../utils/inviteCodes');
    const inviteCode = generateLongCode();
    const shortCode = storedShortCode(generateShortCode());
    const familyName = `${first_name}'s Family`;

    const newFamily = await pool.query(
      `INSERT INTO families (name, invite_code, short_invite_code, created_by, is_personal)
       VALUES ($1, $2, $3, $4, true) RETURNING id`,
      [familyName, inviteCode, shortCode, userId]
    );

    await pool.query(
      `INSERT INTO family_members (family_id, user_id, role, color)
       VALUES ($1, $2, 'admin', '#1a8fa8')`,
      [newFamily.rows[0].id, userId]
    );

    const token = jwt.sign(
      { id: userId },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    return successResponse(res, 201, 'User registered successfully', {
      token,
      user: newUser.rows[0],
    });

  } catch (error) {
    console.error('Register error:', error.message);
    return errorResponse(res, 500, 'Server error');
  }
};

module.exports = register;