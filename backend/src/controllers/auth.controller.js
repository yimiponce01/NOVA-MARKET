export class AuthController {
  constructor(authService) { this.authService = authService; }

  me = async (req, res, next) => {
    try {
      const user = await this.authService.me(req.user.sub);
      res.json({ success: true, data: user, message: 'Sesión vigente.' });
    } catch (error) { next(error); }
  };
}
