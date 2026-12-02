const pool = require('../../config/db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const validateRegister = require('../../utils/validation/registerValidation');
const {errorResponse,successResponse} = require('../../utils/response/responseHandlers');

const register = async (req, res) => {
  const { age, address, occupation, password } = req.body;
  let client;

  try {

    // Validate user input
    const {isValid, message} = validateRegister(req.body);
    if (!isValid) {
      return errorResponse(res, 400, message);
    }

    // Store the trimmed values, not the raw input
    const first_name = req.body.first_name.trim();
    const last_name = req.body.last_name.trim();
    const email = req.body.email.trim();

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

    // User, personal family and membership are saved together or not at all,
    // so a failed family insert can't leave an orphan user row behind.
    client = await pool.connect();
    await client.query('BEGIN');

    // Save user to database
    const newUser = await client.query(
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
    // families.name is capped at 100 chars
    const familyName = `${first_name}'s Family`.slice(0, 100);

    const newFamily = await client.query(
      `INSERT INTO families (name, invite_code, short_invite_code, created_by, is_personal)
       VALUES ($1, $2, $3, $4, true) RETURNING id`,
      [familyName, inviteCode, shortCode, userId]
    );

    await client.query(
      `INSERT INTO family_members (family_id, user_id, role, color)
       VALUES ($1, $2, 'admin', '#1a8fa8')`,
      [newFamily.rows[0].id, userId]
    );

    await client.query('COMMIT');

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
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Register error:', error.message);
    return errorResponse(res, 500, 'Server error');
  } finally {
    if (client) client.release();
  }
};

module.exports = register;